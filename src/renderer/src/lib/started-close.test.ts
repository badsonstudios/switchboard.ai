// A starter's `close_session`, in the window (#1844): what is closed, what is
// never closed, and that a worktree goes only through the close question's
// own rule and reads.
import { describe, expect, it } from 'vitest';
import { closeStartedCard, forgetGone, type StartedCloseDeps } from './started-close';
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
    busy: () => false,
    draft: () => false,
    shown: () => false,
    leaving: new Set(),
    unsaved: () => false,
    retire: (id) => {
      retired.push(id);
      list = list.filter((s) => s.id !== id);
      return true;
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

  it('only looks into the message box when that is all it was asked, and closes nothing', async () => {
    const look = { requestId: 'r', cardId: 'w1', removeWorktree: false, look: true } as const;
    for (const typed of [true, false]) {
      const w = run({ draft: () => typed, pinned: () => true });
      await closeStartedCard(w.deps, look);
      expect(w.retired).toEqual([]);
      expect(w.answers).toEqual([{ requestId: 'r', closed: false, ...(typed ? { notClosed: 'draft' } : {}) }]);
    }
    const seen = run({ shown: (id) => id === 'w1' });
    await closeStartedCard(seen.deps, look);
    expect(seen.answers).toEqual([{ requestId: 'r', closed: false, shown: true }]);
    const gone = run();
    await closeStartedCard(gone.deps, { ...look, cardId: 'nobody' });
    expect(gone.answers).toEqual([{ requestId: 'r', closed: false, notClosed: 'gone' }]);
  });

  it('never closes a pinned card, and says a card that is gone is gone', async () => {
    const pinned = run({ pinned: () => true });
    await closeStartedCard(pinned.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(pinned.retired).toEqual([]);
    expect(pinned.answers).toEqual([{ requestId: 'r', closed: false, notClosed: 'pinned' }]);
    const gone = run();
    await closeStartedCard(gone.deps, { requestId: 'r', cardId: 'nope', removeWorktree: false });
    expect(gone.answers).toEqual([{ requestId: 'r', closed: false, notClosed: 'gone' }]);
    const noGrid = run({ retire: () => false });
    await closeStartedCard(noGrid.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(noGrid.answers).toEqual([{ requestId: 'r', closed: false, notClosed: 'gone' }]);
  });

  it('looks again before closing: one that is working or asking by now is left alone', async () => {
    const busy = run({ busy: () => true });
    await closeStartedCard(busy.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(busy.retired).toEqual([]);
    expect(busy.removed).toEqual([]);
    expect(busy.answers).toEqual([{ requestId: 'r', closed: false, notClosed: 'busy' }]);
  });

  it('decides and closes with nothing awaited in between, and says "closed" before reading the worktree', async () => {
    let read = false;
    const order: string[] = [];
    const w = run({
      load: () => {
        read = true;
        order.push('load');
        return Promise.resolve({ check: clean, dry: ready });
      },
    });
    const inner = w.deps.retire;
    w.deps.retire = (id) => {
      order.push(read ? 'retire-after-load' : 'retire');
      return inner(id);
    };
    const inner2 = w.deps.answer;
    w.deps.answer = (r) => {
      order.push(r.worktree && 'pending' in r.worktree ? 'answer-pending' : 'answer');
      inner2(r);
    };
    await closeStartedCard(w.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(order).toEqual(['retire', 'answer-pending', 'load', 'answer']);
  });

  it('a session that turned up in the worktree while it was read keeps it', async () => {
    const w = run();
    const loaded = w.deps.load!;
    const list = [card('orch', '/repo'), card('late', '/wt/orch-1')];
    w.deps.load = async (p, f) => {
      const got = await loaded(p, f);
      w.deps.sessions = () => list;
      return got;
    };
    await closeStartedCard(w.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(w.removed).toEqual([]);
    expect(w.answers[1]).toEqual({ requestId: 'r', closed: true, worktree: { removed: false, why: 'not-offered' } });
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
    expect(dirty.answers).toEqual([
      { requestId: 'r', closed: true, worktree: { pending: true, folder: '/wt/orch-1' } },
      { requestId: 'r', closed: true, worktree: { removed: false, why: 'dirty' } },
    ]);
    const unknown = run({
      load: () => Promise.resolve({ check: { ...clean, dirty: null }, dry: ready }),
    });
    await closeStartedCard(unknown.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(unknown.removed).toEqual([]);
    expect(unknown.answers[1].worktree).toEqual({ removed: false, why: 'unreadable' });
    const unread = run({ load: () => Promise.resolve({ check: null, dry: null }) });
    await closeStartedCard(unread.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(unread.removed).toEqual([]);
    expect(unread.answers[1].worktree).toEqual({ removed: false, why: 'failed' });
  });

  it('says that a worktree is locked, or that a link in it is not back, by name (issue 2166)', async () => {
    const locked = run({ load: () => Promise.resolve({ check: clean, dry: { kind: 'refused', code: 'locked', detail: 'on a stick' } }) });
    await closeStartedCard(locked.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(locked.removed).toEqual([]);
    expect(locked.answers[1].worktree).toEqual({ removed: false, why: 'locked', detail: 'on a stick' });
    const out = run({ remove: () => Promise.resolve({ kind: 'refused', code: 'links-out', detail: 'Not back in place: a.' }) });
    await closeStartedCard(out.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(out.answers[1].worktree).toEqual({ removed: false, why: 'links-out', detail: 'Not back in place: a.' });
    const left = run({ remove: () => Promise.resolve({ kind: 'refused', code: 'folder-left', detail: '/wt is empty.' }) });
    await closeStartedCard(left.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(left.answers[1].worktree).toEqual({ removed: false, why: 'folder-left', detail: '/wt is empty.' });
    const other = run({ remove: () => Promise.resolve({ kind: 'refused', code: 'git-failed', detail: 'no' }) });
    await closeStartedCard(other.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(other.answers[1].worktree).toEqual({ removed: false, why: 'refused', detail: 'git-failed: no' });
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

  it('two closed one after the other: the first is still in the list, and does not keep the worktree', async () => {
    const list = [card('orch', '/repo'), card('w1', '/wt/orch-1'), card('r1', '/wt/orch-1')];
    const waitedFor: (readonly string[])[] = [];
    const w = run({
      sessions: () => list,
      // main has not said yet that either is gone
      retire: () => true,
      remove: (_p, _f, closed) => {
        waitedFor.push(closed);
        return Promise.resolve<RemoveStepsOutcome>({ kind: 'removed', branchKept: null });
      },
    });
    await closeStartedCard(w.deps, { requestId: '1', cardId: 'w1', removeWorktree: false });
    await closeStartedCard(w.deps, { requestId: '2', cardId: 'r1', removeWorktree: true });
    expect(w.answers.at(-1)).toEqual({ requestId: '2', closed: true, worktree: { removed: true, folder: '/wt/orch-1' } });
    // the removal waits for both, and main is told not to count either
    expect([...waitedFor[0]].sort()).toEqual(['r1', 'w1']);
  });

  it('a closed card that has gone and is opened again counts as somebody working there', async () => {
    const leaving = new Set(['w1']);
    forgetGone(leaving, [{ id: 'w1' }, { id: 'r1' }]);
    expect([...leaving]).toEqual(['w1']);
    forgetGone(leaving, [{ id: 'r1' }]);
    expect(leaving.size).toBe(0);
    const w = run({ leaving, list: [card('orch', '/repo'), card('w1', '/wt/orch-1'), card('r1', '/wt/orch-1')] });
    await closeStartedCard(w.deps, { requestId: 'r', cardId: 'r1', removeWorktree: true });
    expect(w.removed).toEqual([]);
  });

  it('keeps a worktree with a file that is open and not saved', async () => {
    const asked: string[] = [];
    const w = run({ unsaved: (names) => (asked.push(...names), true) });
    // the file may be open under any name the folder has here
    await closeStartedCard(w.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true, folders: ['/W~1/orch-1', '/wt/orch-1'] });
    expect(asked).toEqual(['/wt/orch-1', '/W~1/orch-1']);
    expect(w.removed).toEqual([]);
    expect(w.answers[1].worktree).toEqual({ removed: false, why: 'unsaved' });
    // typed into while the removal waited for the session to end: App does not remove it, and that is why
    let typed = false;
    const late = run({
      unsaved: () => typed,
      remove: () => ((typed = true), Promise.resolve<RemoveStepsOutcome>({ kind: 'failed' })),
    });
    await closeStartedCard(late.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(late.answers[1].worktree).toEqual({ removed: false, why: 'unsaved' });
  });

  it('leaves a session the user has typed something into, worktree and all', async () => {
    const typed = run({ draft: () => true });
    await closeStartedCard(typed.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(typed.retired).toEqual([]);
    expect(typed.removed).toEqual([]);
    expect(typed.answers).toEqual([{ requestId: 'r', closed: false, notClosed: 'draft' }]);
  });

  it('keeps a worktree on no branch whose commits nothing else has, or may not have', async () => {
    for (const [loose, removed] of [[2, false], [null, false], [undefined, false], [0, true]] as const) {
      const w = run({ load: () => Promise.resolve({ check: { ...clean, branch: null, ...(loose === undefined ? {} : { loose }) }, dry: ready }) });
      await closeStartedCard(w.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
      expect(w.removed).toEqual(removed ? ['/wt/orch-1'] : []);
      expect(w.answers[1].worktree).toEqual(removed ? { removed: true, folder: '/wt/orch-1' } : { removed: false, why: 'no-branch' });
    }
  });

  it('removes only the folder main meant', async () => {
    const other = run();
    await closeStartedCard(other.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true, folders: ['/wt/orch-2'] });
    expect(other.removed).toEqual([]);
    expect(other.answers).toEqual([{ requestId: 'r', closed: true, worktree: { removed: false, why: 'not-offered' } }]);
    const same = run();
    await closeStartedCard(same.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true, folders: ['/wt/orch-1/'] });
    expect(same.removed).toEqual(['/wt/orch-1']);
  });

  it('knows the folder by any name main has for it, and never takes another one for it', async () => {
    const closing = async (folders: string[], list?: RailSession[]): Promise<string[]> => {
      const w = run(list ? { list } : {});
      await closeStartedCard(w.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true, folders });
      return w.removed;
    };
    // the short name the start wrote down, and the filesystem's own
    expect(await closing(['/W~1/ORCH-1~1', '/wt/orch-1'])).toEqual(['/wt/orch-1']);
    // names that only look alike: beside it, above it, below it, and a short name alone
    for (const other of ['/wt/orch-10', '/wt/orch', '/wt', '/wt/orch-1/packages', '/W~1/ORCH-1~1']) {
      expect(await closing([other])).toEqual([]);
    }
    // it opened in the folder main means, and its agent has gone into orch-1 since: orch-1 is not what main meant
    const moved = { ...card('w1', '/wt/orch-2'), workFolder: '/wt/orch-1', autoKey: '/wt/orch-1' } as unknown as RailSession;
    expect(await closing(['/wt/orch-2'], [card('orch', '/repo'), moved])).toEqual([]);
  });

  it('a session that opened while the removal was checked keeps the worktree', async () => {
    const w = run({ remove: () => Promise.resolve<RemoveStepsOutcome>({ kind: 'session-opened' }) });
    await closeStartedCard(w.deps, { requestId: 'r', cardId: 'w1', removeWorktree: true });
    expect(w.answers[1].worktree).toEqual({ removed: false, why: 'not-offered' });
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
