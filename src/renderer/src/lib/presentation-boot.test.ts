// @vitest-environment jsdom
//
// #1485 — the removed "on submit" setting is wiped from the ui blob at boot.
//
// A workspace saved before the removal can still hold `presentationPolicy`
// (the owner's had "Collapse on submit" on one group). Nothing reads it any
// more; this pins that the record is also DELETED, so no later build can read
// it back, and that a workspace without it costs no write.
import { afterEach, describe, it, expect } from 'vitest';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { loadUiState, uiAll } from './ui-state';
import type { OrderFrom } from '../../../shared/upgrade';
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
    { id: 'a', title: 'a', status: 'idle' as const },
    { id: 'z', title: 'z', status: 'idle' as const },
    { id: 'b', title: 'b', status: 'idle' as const },
  ];
  // how it was before the upgrade (issue 2260), which has taken the sessions out of their groups
  const FROM: OrderFrom = {
    groups: ['g1'],
    groupOf: { a: 'g1', b: 'g1' },
    starters: {},
    pms: [],
    projects: [],
    cards: ['y', 'a', 'z', 'b'],
  };
  const notAsked = (): Promise<boolean> => Promise.reject(new Error('no folder is in doubt'));
  const shown = (): string[] => sessionStore.getRailOrder().flat.map((s) => s.id);

  it('keeps what stood where, writes it once, and leaves the old order as it was', async () => {
    const { pushed } = bridgeAnswering({ railOrder: OLD, theme: 'nordic' });
    await loadUiState();
    sessionStore.setSessions(sessions);
    initPresentation();
    expect(await seedPlainOrder(FROM, notAsked)).toBe(true);
    expect(shown()).toEqual(['b', 'a', 'z', 'y']);
    expect(uiAll()).toMatchObject({ plainOrder: ['b', 'a', 'z', 'y'], railOrder: OLD, theme: 'nordic' });
    const writes = pushed.length;
    // the order is the user's from here on: a later start does not go back
    sessionStore.setPlainOrder(['y', 'z', 'a', 'b']);
    expect(await seedPlainOrder(FROM, notAsked)).toBe(true);
    expect(shown()).toEqual(['y', 'z', 'a', 'b']);
    expect(pushed.length).toBeGreaterThanOrEqual(writes);
    expect(uiAll()).toMatchObject({ railOrder: OLD });
  });

  it('a later start reads the new order, and not the old one', async () => {
    bridgeAnswering({ railOrder: OLD, plainOrder: ['z', 'b', 'y', 'a'] });
    await loadUiState();
    sessionStore.setSessions(sessions);
    initPresentation();
    expect(await seedPlainOrder(FROM, notAsked)).toBe(true);
    expect(shown()).toEqual(['z', 'b', 'y', 'a']);
  });

  it('a new user has nothing to bring over, and the key says it was done', async () => {
    bridgeAnswering({});
    await loadUiState();
    sessionStore.setSessions([]);
    initPresentation();
    expect(await seedPlainOrder(null, notAsked)).toBe(true);
    expect(uiAll()).toHaveProperty('plainOrder', []);
  });

  describe('while git still owes an answer', () => {
    const IN_ONE = { 'project:one:/one': ['c', 'b'], ungrouped: ['z', 'c'] };
    const project = (worktrees: string[] | null): Parameters<typeof sessionStore.setProjects>[0][number] => ({
      id: 'one',
      name: 'one',
      color: GROUP_PALETTE[0],
      commonDir: '/one/.git',
      primaryPath: '/one',
      hiddenWorktrees: [],
      worktrees: worktrees?.map((path) => ({ path, primary: path === '/one', branch: 'main', head: 'a', detached: false })) ?? null,
    });
    const cards = (answered: boolean): Parameters<typeof sessionStore.setSessions>[0] => [
      { id: 'z', title: 'z', status: 'idle' },
      ...['b', 'c'].map((id) => ({
        id,
        title: id,
        status: 'idle' as const,
        folder: '/one',
        ...(answered ? { autoKey: '/one', repoKey: '/one/.git' } : {}),
      })),
    ];
    const start = async (worktrees: string[] | null, answered: boolean): Promise<unknown[]> => {
      const { pushed } = bridgeAnswering({ railOrder: IN_ONE });
      await loadUiState();
      sessionStore.setSessions(cards(answered));
      sessionStore.setProjects([project(worktrees)]);
      initPresentation();
      return pushed;
    };
    const there = (): Promise<boolean> => Promise.resolve(false);
    const gone = (): Promise<boolean> => Promise.resolve(true);
    afterEach(() => sessionStore.setProjects([]));

    it.each([
      ['the project did not answer', null, true],
      ['the sessions have no repository yet', ['/one'], false],
      ['nothing answered', null, false],
    ])('%s: shown and not written, tidied up and still not written, and right once it answers', async (_what, worktrees, answered) => {
      const pushed = await start(worktrees, answered);
      expect(await seedPlainOrder(null, there)).toBe(false);
      expect(shown().sort()).toEqual(['b', 'c', 'z']);
      sessionStore.prunePlainOrder(['b', 'z']);
      expect(uiAll()).not.toHaveProperty('plainOrder');
      expect(pushed).toEqual([]);

      sessionStore.setSessions(cards(true));
      sessionStore.setProjects([project(['/one'])]);
      expect(await seedPlainOrder(null, notAsked)).toBe(true);
      expect(shown()).toEqual(['c', 'b', 'z']);
      expect(uiAll()).toMatchObject({ plainOrder: ['c', 'b', 'z'], railOrder: IN_ONE });
    });

    it('the folder is gone: there is nothing to wait for, and it is what 0.8.167 drew without it', async () => {
      await start(null, false);
      expect(await seedPlainOrder(null, gone)).toBe(true);
      // two in one folder, then the one alone
      expect(uiAll()).toMatchObject({ plainOrder: ['b', 'c', 'z'] });
    });

    it('git answers while the disk is asked: what was made before that is not written', async () => {
      await start(null, true);
      const made = seedPlainOrder(null, () => {
        sessionStore.setProjects([project(['/one'])]);
        return gone();
      });
      expect(await made).toBe(false);
      expect(uiAll()).not.toHaveProperty('plainOrder');
    });

    it('an order the user makes meanwhile is the order', async () => {
      await start(null, true);
      expect(await seedPlainOrder(null, there)).toBe(false);
      sessionStore.setPlainOrder(['b', 'z', 'c']);
      expect(uiAll()).toHaveProperty('plainOrder', ['b', 'z', 'c']);
      sessionStore.setProjects([project(['/one'])]);
      expect(await seedPlainOrder(null, notAsked)).toBe(true);
      expect(uiAll()).toHaveProperty('plainOrder', ['b', 'z', 'c']);
      // the project's two in that order (the old one had c first), then the one in none
      expect(shown()).toEqual(['b', 'c', 'z']);
    });
  });
});

// The upgrade runs in the same first start, before this, and changes who is a
// PM, who started whom and what is a project (issue 2260). So the same workspace
// is put in order twice here: as it was, and as the upgrade left it.
describe('the first order, after the upgrade changed what it is made from (issue 2260)', () => {
  type Card = Parameters<typeof sessionStore.setSessions>[0][number];
  type Project = Parameters<typeof sessionStore.setProjects>[0][number];
  const ORDER = { 'project:one:/one': ['pm2', 'a'], g1: ['x', 'helper'], ungrouped: ['l2', 'pmLoose', 'l1'] };
  const card = (id: string, folder: string, answered: boolean): Card => ({
    id,
    title: id,
    status: 'idle',
    folder,
    ...(answered ? { autoKey: folder, repoKey: folder + '/.git' } : {}),
  });
  const project = (id: string, answered: boolean): Project => ({
    id,
    name: id,
    color: GROUP_PALETTE[0],
    commonDir: '/' + id + '/.git',
    primaryPath: '/' + id,
    hiddenWorktrees: [],
    worktrees: answered ? [{ path: '/' + id, primary: true, branch: 'main', head: 'a', detached: false }] : null,
  });
  /** project one: two PMs, the worker of each, a plain one. In a group: x, and the helper it started. The rest is loose. */
  const cards = (answered: boolean): Card[] => [
    card('a', '/one', answered),
    card('l1', '/l1', answered),
    card('x', '/x', answered),
    card('helper', '/elsewhere', answered),
    card('pm1', '/one', answered),
    card('w1', '/one', answered),
    card('pm2', '/one', answered),
    card('w2', '/one', answered),
    card('pmLoose', '/two', answered),
    card('l2', '/l2', answered),
  ];
  const WAS = { starters: { helper: 'x', w1: 'pm1', w2: 'pm2' }, pms: ['pm1', 'pm2', 'pmLoose'] };
  const FROM: OrderFrom = {
    ...WAS,
    groups: ['g1'],
    groupOf: { x: 'g1' },
    projects: ['one'],
    cards: cards(true).map((c) => c.id),
  };
  const saved = (): string[] => uiAll().plainOrder as string[];

  async function asItWas(answered: boolean, isGone: boolean): Promise<string[]> {
    bridgeAnswering({ railOrder: ORDER });
    await loadUiState();
    sessionStore.setSessions(cards(answered));
    sessionStore.setProjects([project('one', answered)]);
    sessionStore.setStarters(new Map(Object.entries(WAS.starters)));
    sessionStore.setPmCards(new Set(WAS.pms));
    initPresentation();
    await seedPlainOrder(FROM, () => Promise.resolve(isGone));
    return saved();
  }
  /** pm2 is the PM, pm1 is plain, pmLoose has a project of its own, the helper stands by itself, and there is a new PM card */
  async function upgraded(answered: boolean): Promise<void> {
    bridgeAnswering({ railOrder: ORDER });
    await loadUiState();
    sessionStore.setSessions([...cards(answered), card('new-pm', '/three', answered)]);
    sessionStore.setProjects([project('one', answered), project('two', answered), project('three', answered)]);
    sessionStore.setStarters(new Map(Object.entries({ w1: 'pm2', w2: 'pm2' })));
    sessionStore.setPmCards(new Set(['pm2', 'pmLoose', 'new-pm']));
    initPresentation();
  }
  afterEach(() => {
    sessionStore.setProjects([]);
    sessionStore.setStarters(new Map());
    sessionStore.setPmCards(new Set());
  });

  it('is the order from before it', async () => {
    const want = await asItWas(true, false);
    // project one as it was dragged, the group, the loose ones, and last whoever a PM had started
    expect(want.filter((id) => !['w1', 'w2'].includes(id))).toEqual(['pm2', 'a', 'pm1', 'x', 'helper', 'l2', 'pmLoose', 'l1']);
    await upgraded(true);
    expect(await seedPlainOrder(FROM, () => Promise.resolve(false))).toBe(true);
    expect(saved()).toEqual(want);
  });

  it('also when git answers late: nothing is written before that', async () => {
    const want = await asItWas(true, false);
    await upgraded(false);
    expect(await seedPlainOrder(FROM, () => Promise.resolve(false))).toBe(false);
    expect(uiAll()).not.toHaveProperty('plainOrder');
    sessionStore.setSessions([...cards(true), card('new-pm', '/three', true)]);
    sessionStore.setProjects(['one', 'two', 'three'].map((id) => project(id, true)));
    expect(await seedPlainOrder(FROM, () => Promise.resolve(false))).toBe(true);
    expect(saved()).toEqual(want);
  });

  it('and when a drive is missing: what 0.8.167 drew without it', async () => {
    const want = await asItWas(false, true);
    await upgraded(false);
    expect(await seedPlainOrder(FROM, () => Promise.resolve(true))).toBe(true);
    expect(saved()).toEqual(want);
  });
});
