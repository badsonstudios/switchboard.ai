// Removing a worktree as steps (issue 1746): the dry run first, the
// worktree's sessions closed and waited for (but never a card the caller has
// just closed itself), then the removal; and what the bulk close says once.
import { describe, it, expect, vi } from 'vitest';
import { bulkRemoveWords, removeEach, removeWorktreeSteps, type RemoveStepsDeps } from './worktree-remove';
import type { RemoveOutcome, RemoveRequest } from '../../../shared/projects';
import type { RailSession } from '../model/types';

const sess = (id: string, liveId?: string): RailSession => ({ id, title: id, folder: '/wt/feat', ...(liveId ? { liveId } : {}) });

function deps(over: {
  dry?: RemoveOutcome | null;
  real?: RemoveOutcome | null;
  here?: RailSession[];
  /** how many waits until every session reads as ended */
  endsAfter?: number;
}): RemoveStepsDeps & { calls: RemoveRequest[]; retired: string[][]; working: number } {
  const calls: RemoveRequest[] = [];
  const retired: string[][] = [];
  let waits = 0;
  const here = over.here ?? [];
  const d = {
    calls,
    retired,
    working: 0,
    removeWorktree: (req: RemoveRequest): Promise<RemoveOutcome | null> => {
      calls.push(req);
      const dry: RemoveOutcome | null = over.dry === undefined ? { kind: 'ready' } : over.dry;
      const real: RemoveOutcome | null =
        over.real === undefined ? { kind: 'removed', branchDeleted: false, branchKept: 'feat' } : over.real;
      return Promise.resolve(req.dryRun ? dry : real);
    },
    sessionsHere: () => here,
    allSessions: () => (waits >= (over.endsAfter ?? 0) ? here.map((s) => ({ ...s, liveId: undefined })) : here),
    retireCards: (ids: string[]) => void retired.push(ids),
    wait: () => {
      waits++;
      return Promise.resolve();
    },
    onWorking: () => {
      d.working++;
    },
  };
  return d;
}

describe('removeWorktreeSteps', () => {
  it('dry run, close the sessions there, wait, remove — never forced unless asked', async () => {
    const d = deps({ here: [sess('a', 'L1'), sess('b', 'L2')], endsAfter: 2 });
    const r = await removeWorktreeSteps(d, 'p1', '/wt/feat', { force: false, keepBranch: true });
    expect(r).toEqual({ kind: 'removed', branchKept: 'feat' });
    expect(d.calls.map((c) => [c.dryRun ?? false, c.force, c.keepBranch])).toEqual([
      [true, false, true],
      [false, false, true],
    ]);
    expect(d.retired).toEqual([['a', 'b']]);
    expect(d.working).toBe(1);
  });

  it('passes on what main says about one that went, and that the user saw what is left (issue 2184)', async () => {
    const d = deps({ real: { kind: 'removed', branchDeleted: true, detail: 'The links are still in /wt/feat.links-1.' } });
    const r = await removeWorktreeSteps(d, 'p1', '/wt/feat', { force: false, keepBranch: false, finish: 'look-1' });
    expect(r).toEqual({ kind: 'removed', branchKept: null, detail: 'The links are still in /wt/feat.links-1.' });
    expect(d.calls.map((c) => c.finish)).toEqual(['look-1', 'look-1']);
  });

  it('does not close a second time the cards the caller has just closed, but waits for them', async () => {
    const d = deps({ here: [sess('a', 'L1'), sess('b', 'L2')], endsAfter: 3 });
    const r = await removeWorktreeSteps(d, 'p1', '/wt/feat', { force: false, keepBranch: true }, ['a']);
    expect(r.kind).toBe('removed');
    expect(d.retired).toEqual([['b']]);
  });

  it('one that closes nobody stops for any other card there, also one whose session is only starting (issue 2147)', async () => {
    const here = [sess('a', 'L1')];
    const at = async (when: 'before' | 'while waiting' | 'never') => {
      const list = when === 'before' ? [...here, sess('new')] : [...here];
      const d = { ...deps({ here: list, endsAfter: 1 }), closesNone: true };
      const wait = d.wait;
      d.wait = (ms) => {
        if (when === 'while waiting') list.push(sess('new'));
        return wait(ms);
      };
      const r = await removeWorktreeSteps(d, 'p1', '/wt/feat', { force: false, keepBranch: true }, ['a']);
      // main looks once more, by its own list of cards
      expect(d.calls.filter((c) => !c.dryRun).map((c) => c.unusedBut)).toEqual(r.kind === 'removed' ? [['a']] : []);
      return [r.kind, d.calls.filter((c) => !c.dryRun).length, d.retired.length];
    };
    expect(await at('before')).toEqual(['session-opened', 0, 0]);
    expect(await at('while waiting')).toEqual(['session-opened', 0, 0]);
    expect(await at('never')).toEqual(['removed', 1, 0]);
  });

  it('a card the bulk close shut in ANOTHER folder, still ending, does not hold this removal up', async () => {
    const d = deps({ here: [sess('a', 'L1')], endsAfter: 1 });
    const elsewhere = sess('slow', 'L9');
    const base = d.allSessions;
    d.allSessions = () => [...base(), elsewhere]; // never ends
    const r = await removeWorktreeSteps(d, 'p1', '/wt/feat', { force: false, keepBranch: true }, ['a', 'slow']);
    expect(r.kind).toBe('removed');
    expect(d.retired).toEqual([]);
  });

  it('the single close: its own card is the only one there, and nothing is retired again', async () => {
    const d = deps({ here: [sess('a', 'L1')], endsAfter: 1 });
    await removeWorktreeSteps(d, 'p1', '/wt/feat', { force: false, keepBranch: true }, ['a']);
    expect(d.retired).toEqual([]);
  });

  it('a refused dry run closes nothing and removes nothing', async () => {
    const d = deps({ dry: { kind: 'refused', code: 'dirty', files: ['x'] }, here: [sess('a', 'L1')] });
    const r = await removeWorktreeSteps(d, 'p1', '/wt/feat', { force: false, keepBranch: true });
    expect(r).toEqual({ kind: 'refused', code: 'dirty' });
    expect(d.retired).toEqual([]);
    expect(d.calls).toHaveLength(1);
  });

  it('no answer to the dry run (or a thrown one) is a failure, and nothing is closed', async () => {
    const d = deps({ dry: null, here: [sess('a', 'L1')] });
    expect(await removeWorktreeSteps(d, 'p1', '/wt/feat', { force: false, keepBranch: true })).toEqual({ kind: 'failed' });
    expect(d.retired).toEqual([]);
    const thrown = deps({});
    thrown.removeWorktree = () => Promise.reject(new Error('ipc'));
    expect(await removeWorktreeSteps(thrown, 'p1', '/wt/feat', { force: false, keepBranch: true })).toEqual({ kind: 'failed' });
  });

  it('a session that will not end: nothing is removed', async () => {
    const d = deps({ here: [sess('a', 'L1')], endsAfter: 10_000 });
    const r = await removeWorktreeSteps(d, 'p1', '/wt/feat', { force: false, keepBranch: true });
    expect(r).toEqual({ kind: 'still-open' });
    expect(d.calls.filter((c) => !c.dryRun)).toHaveLength(0);
    expect(d.working).toBe(0);
  });

  it('the removal itself refused or unanswered', async () => {
    const refused = deps({ real: { kind: 'refused', code: 'other-checkout', detail: 'x' } });
    expect(await removeWorktreeSteps(refused, 'p1', '/wt/feat', { force: false, keepBranch: true })).toEqual({
      kind: 'refused',
      code: 'other-checkout',
      detail: 'x',
    });
    const none = deps({ real: null });
    expect(await removeWorktreeSteps(none, 'p1', '/wt/feat', { force: false, keepBranch: true })).toEqual({ kind: 'failed' });
  });

  it('a removal that deleted the branch says no branch was kept', async () => {
    const d = deps({ real: { kind: 'removed', branchDeleted: true } });
    expect(await removeWorktreeSteps(d, 'p1', '/wt/feat', { force: false, keepBranch: false })).toEqual({
      kind: 'removed',
      branchKept: null,
    });
  });
});

describe('removeEach', () => {
  it('runs every ticked worktree in turn; one that fails or throws does not stop the next', async () => {
    const order: string[] = [];
    const results = await removeEach(
      [
        { projectId: 'p1', folder: '/wt/a-wt' },
        { projectId: 'p1', folder: '/wt/b-wt/' },
        { projectId: 'p2', folder: 'C:\\wt\\c-wt' },
      ],
      async ({ folder }) => {
        order.push(folder);
        if (folder.includes('a-wt')) throw new Error('boom');
        if (folder.includes('b-wt')) return { kind: 'refused', code: 'busy' };
        return { kind: 'removed', branchKept: 'feat/c' };
      }
    );
    expect(order).toEqual(['/wt/a-wt', '/wt/b-wt/', 'C:\\wt\\c-wt']);
    expect(results).toEqual([
      { name: 'a-wt', outcome: { kind: 'failed' } },
      { name: 'b-wt', outcome: { kind: 'refused', code: 'busy' } },
      { name: 'c-wt', outcome: { kind: 'removed', branchKept: 'feat/c' } },
    ]);
  });
});

describe('bulkRemoveWords', () => {
  const t = vi.fn((k: string, o?: Record<string, unknown>) => `${k}${o ? JSON.stringify(o) : ''}`);
  const why = (code: string, detail?: string): string => `refusal:${code}${detail ? `:${detail}` : ''}`;

  it('one sentence for what went, naming each worktree and the branches kept', () => {
    const w = bulkRemoveWords(
      [
        { name: 'a-wt', outcome: { kind: 'removed', branchKept: 'feat/a' } },
        { name: 'b-wt', outcome: { kind: 'removed', branchKept: 'feat/b' } },
      ],
      t,
      why
    );
    expect(w.problems).toBeNull();
    expect(w.said).toBe(
      'worktrees.bulkClose.removed{"count":2,"list":"a-wt, b-wt"} worktrees.bulkClose.branchesKept{"count":2,"list":"feat/a, feat/b"}'
    );
  });

  it('one message for everything that did not go, each with its reason', () => {
    const w = bulkRemoveWords(
      [
        { name: 'a-wt', outcome: { kind: 'removed', branchKept: 'feat/a' } },
        { name: 'b-wt', outcome: { kind: 'refused', code: 'busy' } },
        { name: 'c-wt', outcome: { kind: 'still-open' } },
        { name: 'd-wt', outcome: { kind: 'failed' } },
      ],
      t,
      why
    );
    expect(w.said).toContain('"list":"a-wt"');
    expect(w.problems?.split('\n')).toEqual([
      'worktrees.bulkClose.notRemoved{"count":3}',
      'worktrees.bulkClose.notRemovedLine{"name":"b-wt","why":"refusal:busy"}',
      'worktrees.bulkClose.notRemovedLine{"name":"c-wt","why":"worktrees.bulkClose.whyStillOpen"}',
      'worktrees.bulkClose.notRemovedLine{"name":"d-wt","why":"worktrees.bulkClose.whyFailed"}',
    ]);
  });

  it('shows what is left of one that went, also when all of them went (issue 2184)', () => {
    const w = bulkRemoveWords([{ name: 'a-wt', outcome: { kind: 'removed', branchKept: null, detail: 'Delete /wt/x.' } }], t, why);
    expect(w.said).toContain('"list":"a-wt"');
    expect(w.problems).toBe('worktrees.bulkClose.removedBut{"name":"a-wt","detail":"Delete /wt/x."}');
  });

  it('the clean-up says it under its own heading, and names a session that turned up (issue 1666)', () => {
    const w = bulkRemoveWords(
      [
        { name: 'a-wt', outcome: { kind: 'session-opened' } },
        { name: 'b-wt', outcome: { kind: 'refused', code: 'changed' } },
      ],
      t,
      why,
      'worktrees.cleanup.notRemoved'
    );
    expect(w.said).toBeNull();
    expect(w.problems?.split('\n')).toEqual([
      'worktrees.cleanup.notRemoved{"count":2}',
      'worktrees.bulkClose.notRemovedLine{"name":"a-wt","why":"worktrees.cleanup.whySessionOpened"}',
      'worktrees.bulkClose.notRemovedLine{"name":"b-wt","why":"refusal:changed"}',
    ]);
  });

  it('nothing to say about nothing', () => {
    expect(bulkRemoveWords([], t, why)).toEqual({ said: null, problems: null });
  });
});
