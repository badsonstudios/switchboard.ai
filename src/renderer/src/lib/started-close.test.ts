// A starter's `close_session`, in the window (#1844): what is closed, what is
// never closed, and that a worktree goes only through the close question's
// own rule and reads.
import { describe, expect, it } from 'vitest';
import { closeStartedCard, type StartedCloseDeps } from './started-close';
import type { CloseCardResult } from '../../../shared/started-sessions';
import type { RemoveCheck, RemoveOutcome } from '../../../shared/projects';
import type { RailProject, RailSession } from '../model/types';
import type { RemoveStepsOutcome } from './worktree-remove';

const project = {
  id: 'p1',
  commonDir: '/repo/.git',
  worktrees: [
    { path: '/repo', branch: 'main', primary: true },
    { path: '/wt/orch-1', branch: 'feature/a' },
  ],
} as unknown as RailProject;

function card(id: string, folder: string): RailSession {
  return { id, title: id, folder, repoKey: '/repo/.git', status: 'ended' } as unknown as RailSession;
}

const clean: RemoveCheck = { dirty: [], unmerged: 0 } as unknown as RemoveCheck;
const ready = { kind: 'ready' } as unknown as RemoveOutcome;

function run(over: Partial<StartedCloseDeps> & { list?: RailSession[] } = {}) {
  const answers: CloseCardResult[] = [];
  const retired: string[] = [];
  const removed: string[] = [];
  let list = over.list ?? [card('orch', '/repo'), card('w1', '/wt/orch-1')];
  const deps: StartedCloseDeps = {
    sessions: () => list,
    projects: () => [project],
    pinned: () => false,
    retire: (id) => {
      retired.push(id);
      list = list.filter((s) => s.id !== id);
    },
    load: () => Promise.resolve({ check: clean, dry: ready }),
    remove: (_p, folder) => {
      removed.push(folder);
      return Promise.resolve<RemoveStepsOutcome>({ kind: 'removed', branchKept: 'feature/a' });
    },
    answer: (r) => answers.push(r),
    ...over,
  };
  return { deps, answers, retired, removed };
}

describe('closeStartedCard', () => {
  it('closes the card and leaves the worktree when removal was not asked for', async () => {
    const w = run();
    await closeStartedCard(w.deps, { requestId: 'r', cardId: 'w1', removeWorktree: false });
    expect(w.retired).toEqual(['w1']);
    expect(w.removed).toEqual([]);
    expect(w.answers).toEqual([{ requestId: 'r', closed: true }]);
  });

  it('never closes a pinned card, and says a card that is gone is gone', async () => {
    const pinned = run({ pinned: () => true });
    await closeStartedCard(pinned.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(pinned.retired).toEqual([]);
    expect(pinned.answers).toEqual([{ requestId: 'r', closed: false, notClosed: 'pinned' }]);
    const gone = run();
    await closeStartedCard(gone.deps, { requestId: 'r', cardId: 'nope', removeWorktree: false });
    expect(gone.answers).toEqual([{ requestId: 'r', closed: false, notClosed: 'gone' }]);
  });

  it('removes a clean worktree the close left empty: closed first, then how it ended', async () => {
    const w = run();
    await closeStartedCard(w.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(w.retired).toEqual(['w1']);
    expect(w.removed).toEqual(['/wt/orch-1']);
    expect(w.answers).toEqual([
      { requestId: 'r', closed: true, worktree: { pending: true, folder: '/wt/orch-1' } },
      { requestId: 'r', closed: true, worktree: { removed: true, folder: '/wt/orch-1' } },
    ]);
  });

  it('keeps a dirty or unreadable worktree, and still closes the card', async () => {
    const dirty = run({ load: () => Promise.resolve({ check: { ...clean, dirty: ['a.ts'] }, dry: ready }) });
    await closeStartedCard(dirty.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(dirty.retired).toEqual(['w1']);
    expect(dirty.removed).toEqual([]);
    expect(dirty.answers).toEqual([{ requestId: 'r', closed: true, worktree: { removed: false, why: 'dirty' } }]);
    const unknown = run({
      load: () => Promise.resolve({ check: { ...clean, dirty: null }, dry: ready }),
    });
    await closeStartedCard(unknown.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(unknown.removed).toEqual([]);
    expect(unknown.answers[0].worktree).toEqual({ removed: false, why: 'unreadable' });
    const unread = run({ load: () => Promise.resolve({ check: null, dry: null }) });
    await closeStartedCard(unread.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(unread.removed).toEqual([]);
    expect(unread.answers[0].worktree).toEqual({ removed: false, why: 'failed' });
  });

  it('keeps a worktree another session still works in, and the main checkout', async () => {
    const shared = run({ list: [card('orch', '/repo'), card('w1', '/wt/orch-1'), card('w2', '/wt/orch-1')] });
    await closeStartedCard(shared.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(shared.retired).toEqual(['w1']);
    expect(shared.removed).toEqual([]);
    expect(shared.answers).toEqual([{ requestId: 'r', closed: true, worktree: { removed: false, why: 'not-offered' } }]);
    const main = run({ list: [card('orch', '/repo'), card('w1', '/repo')] });
    await closeStartedCard(main.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(main.removed).toEqual([]);
    expect(main.answers[0].worktree).toEqual({ removed: false, why: 'not-offered' });
  });

  it('says why a removal that started did not finish', async () => {
    const held = run({ remove: () => Promise.resolve<RemoveStepsOutcome>({ kind: 'still-open' }) });
    await closeStartedCard(held.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(held.answers[1].worktree).toEqual({ removed: false, why: 'still-open' });
    const threw = run({ remove: () => Promise.reject(new Error('boom')) });
    await closeStartedCard(threw.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(threw.answers[1].worktree).toEqual({ removed: false, why: 'failed' });
  });
});
