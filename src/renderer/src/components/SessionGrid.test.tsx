// @vitest-environment jsdom
// SessionGrid's first unit tests (#217, flagged again by #224 and #239).
//
// Almost everything in SessionGrid.tsx needs a live dockview to reach, which is
// why it had no unit file at all and four Playwright specs carried P2-E9-07 on
// their own. This file is the one the other effects can grow into; it starts
// with the LAYOUT-MODE surface, because #217 just split that in half:
//
//   lib/layout-mode      what a mode wants (34 tests, already there)
//   lib/layout-sweep     how a plan gets applied (23 tests, new)
//   here                 that the two are wired to each other, and to the store
//
// The `layoutSweepPort` half is the interesting one: `needed` and `plan` are
// pure functions of the store, so they can be asserted exactly — with no grid,
// no Electron and no Playwright — even though `applyLayout` itself cannot run
// until a real `onReady` has opened the `gridReady` fence.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import {
  applyLayout,
  captureSlots,
  cardOnScreen,
  cardShown,
  unreadLost,
  cardWouldShow,
  cycleLayoutMode,
  endedCopy,
  forgetClosedCard,
  forgetDockBacks,
  isDockviewReturn,
  layoutSweepPort,
  noteCardCameHome,
  overlaySaid,
  popOutCardPanel,
  rescueStrandedPopouts,
  revealCardPanel,
  setCardLadder,
  setLayoutMode,
  settleDockedBackCards,
  stepCardLadder,
  toggleMaximizeCard,
} from './SessionGrid';
import type { DockviewApi } from 'dockview-react';
import en from '../../../shared/i18n/locales/en.json';
import { sessionStore } from '../store/session-store';
import { bufferOf, closeBuffer, openBuffer, resetBuffers } from '../lib/edit-buffer';
import { documentPanels, planDocumentOpen, resetDocumentPanels } from '../lib/document-panels';
import { DEFAULT_LAYOUT, withMaximized, withMode } from '../lib/layout-mode';
import type { SweepRequest } from '../lib/layout-sweep';
import type { Ladder } from '../lib/presentation';
import type { RailProject, RailSession } from '../model/types';
import { HOME } from '../lib/workspaces';
import type { PermissionRequestDto } from '../../../shared/ipc/permissions';
import type { PmRecord } from '../../../shared/pm';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';

/** A dockview api that would throw on any real use — the point being that
 *  nothing in these tests may get far enough to touch it. */
const noGrid = {} as never;

/** A sweep request. Every one carries the grid its moves land in, even the two
 *  halves of the port (`needed`, `plan`) that are pure functions of the store
 *  and never look at it. */
const sweep = (req: SweepRequest): SweepRequest & { api: never } => ({ ...req, api: noGrid });

function seed(sessions: readonly (Partial<RailSession> & { id: string })[]): void {
  sessionStore.setSessions(sessions.map((s) => ({ title: s.id, ...s })));
}

function place(cardId: string, ladder: Ladder, poppedOut = false): void {
  sessionStore.setPresentation(cardId, { ladder, poppedOut });
}

// NOTE for whoever grows this file: this resets the STORE, not the module. The
// sweeper behind `applyLayout` is a SessionGrid singleton, so its in-flight and
// queued state survives between tests. Nothing here reaches it (the `gridReady`
// fence is shut in unit-land), but the first test that opens that fence will
// need `vi.resetModules()` and a dynamic import to get a clean one.
beforeEach(() => {
  sessionStore.setSessions([]);
  sessionStore.setActiveCard(null);
  sessionStore.initPresentation(new Map());
  sessionStore.setLayout(DEFAULT_LAYOUT);
  sessionStore.setTearingDown(false);
  sessionStore.setRestoringLayout(false);
});

// ── the mode commands ───────────────────────────────────────────────────────

describe('setLayoutMode / cycleLayoutMode', () => {
  it('writes the mode the user picked', () => {
    setLayoutMode(noGrid, 'focus');
    expect(sessionStore.getLayout().mode).toBe('focus');
  });

  it('is a no-op when that mode is already on and nothing is maximized', () => {
    setLayoutMode(noGrid, 'focus');
    const before = sessionStore.getLayout();
    setLayoutMode(noGrid, 'focus');
    expect(sessionStore.getLayout()).toBe(before); // same object: no re-render
  });

  it('ends a maximize even when the mode is unchanged', () => {
    // Picking a mode is "arrange the whole workspace", which a held maximize
    // would otherwise sit on top of.
    sessionStore.setLayout(withMaximized(withMode('focus'), 'a', { a: 'expanded' }));
    setLayoutMode(noGrid, 'focus');
    expect(sessionStore.getLayout().maximized).toBeNull();
    expect(sessionStore.getLayout().restore).toEqual({});
  });

  it('cycles grid -> focus -> queue -> grid', () => {
    const seen = [sessionStore.getLayout().mode];
    for (let i = 0; i < 3; i++) {
      cycleLayoutMode(noGrid);
      seen.push(sessionStore.getLayout().mode);
    }
    expect(seen).toEqual(['grid', 'focus', 'queue', 'grid']);
  });
});

describe('toggleMaximizeCard', () => {
  beforeEach(() => {
    seed([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    place('a', 'expanded');
    place('b', 'collapsed');
    place('c', 'hidden');
  });

  it('takes the snapshot from the cards as they are right now', () => {
    toggleMaximizeCard(noGrid, 'b');
    const state = sessionStore.getLayout();
    expect(state.maximized).toBe('b');
    // 'c' was hidden BY HAND before the maximize — "restores the prior layout"
    // means it stays hidden afterwards, so the snapshot has to remember it
    expect(state.restore).toEqual({ a: 'expanded', b: 'collapsed', c: 'hidden' });
  });

  it('lets go on the second toggle, and forgets the snapshot with it', () => {
    toggleMaximizeCard(noGrid, 'b');
    // What the take's SWEEP does in the real app, and unit-land does not: the
    // `gridReady` fence is shut here, so no move is ever applied and 'b' would
    // still read as `collapsed`. #818 only undoes a maximize that is still
    // STANDING, so without this the second toggle is a fresh maximize and this
    // test would be asserting against a workspace the app never produces.
    place('b', 'expanded');
    toggleMaximizeCard(noGrid, 'b');
    expect(sessionStore.getLayout().maximized).toBeNull();
    expect(sessionStore.getLayout().restore).toEqual({});
  });

  it('moves the maximize to another card, keeping the ORIGINAL snapshot', () => {
    // The arrangement worth restoring is the one before the first blow-up, not
    // the all-collapsed workspace the first one produced.
    toggleMaximizeCard(noGrid, 'b');
    const first = sessionStore.getLayout().restore;
    // the sweep's half, as above — 'b' is the maximized card and the real app
    // has it expanded by now. The original snapshot is only inherited by the
    // next maximize while the held one is STANDING (#818).
    place('b', 'expanded');
    place('a', 'collapsed');
    toggleMaximizeCard(noGrid, 'a');
    expect(sessionStore.getLayout().maximized).toBe('a');
    expect(sessionStore.getLayout().restore).toEqual(first);
  });

  it('a double-click on a maximize that no longer STANDS is a fresh one (#818)', () => {
    // The trap this catches is not the undo — it is the snapshot. `withMaximized`
    // keeps the ORIGINAL snapshot while a maximize is held, so handing it a state
    // whose stale maximize is still set would let the days-old arrangement be
    // inherited by the new maximize: declined on this gesture, back on the next.
    toggleMaximizeCard(noGrid, 'b');
    const stale = sessionStore.getLayout().restore;
    // the user puts 'b' away by hand at some point over the following days, and
    // rearranges the rest — the workspace no longer looks like that snapshot
    place('b', 'hidden');
    place('a', 'collapsed');
    place('c', 'expanded');

    toggleMaximizeCard(noGrid, 'b');

    const after = sessionStore.getLayout();
    expect(after.maximized).toBe('b'); // a fresh maximize, not an undo
    expect(after.restore).not.toEqual(stale);
    expect(after.restore).toEqual({ a: 'collapsed', b: 'hidden', c: 'expanded' });
  });

  it('does nothing without a grid or a card', () => {
    toggleMaximizeCard(null, 'a');
    toggleMaximizeCard(noGrid, '');
    expect(sessionStore.getLayout()).toEqual(DEFAULT_LAYOUT);
  });
});

// ── the seam: SessionGrid's half of lib/layout-sweep ─────────────────────────

describe('layoutSweepPort.ready — the fence', () => {
  it('is shut before a grid has ever come up', () => {
    // `gridReady` only opens in onReady, after the boot restore has finished
    // placing panels, and nothing here can open it — which is exactly why the
    // machine it guards was moved into lib/layout-sweep, where a test CAN.
    //
    // Its other two clauses (tearing down, replaying a saved layout) are
    // deliberately NOT asserted here: with `gridReady` false they could not
    // fail, so a test for them would only look like coverage. e2e/layout-modes
    // owns the open fence; lib/layout-sweep.test.ts owns what a shut one does.
    expect(layoutSweepPort.ready()).toBe(false);
  });
});

describe('layoutSweepPort.needed — the cheap early-out', () => {
  it('lets a `switch` through under every mode: the user asked for it', () => {
    expect(layoutSweepPort.needed(sweep({ trigger: 'switch' }))).toBe(true);
    sessionStore.setLayout(withMode('queue'));
    expect(layoutSweepPort.needed(sweep({ trigger: 'switch' }))).toBe(true);
  });

  it('drops a reactive pass under `grid` — the most important line in E9-07', () => {
    // Grid means "every session gets a card", so a standing grid sweep would
    // re-expand every card the user collapsed by hand on the next status push.
    // These arrive several a second while agents stream.
    expect(layoutSweepPort.needed(sweep({ trigger: 'react' }))).toBe(false);
  });

  it('lets a reactive pass through under an enforcing mode', () => {
    for (const mode of ['focus', 'queue'] as const) {
      sessionStore.setLayout(withMode(mode));
      expect(layoutSweepPort.needed(sweep({ trigger: 'react' }))).toBe(true);
    }
  });

  it('drops a reactive pass under `grid` even while a maximize is held (#813)', () => {
    // A held maximize used to let every reactive pass through, and each one
    // folded the card focus had just left. A maximize rearranges once.
    sessionStore.setLayout(withMaximized(DEFAULT_LAYOUT, 'a', { a: 'expanded' }));
    expect(layoutSweepPort.needed(sweep({ trigger: 'react' }))).toBe(false);
    // ...while the mode underneath it still reacts
    sessionStore.setLayout(withMaximized(withMode('focus'), 'a', { a: 'expanded' }));
    expect(layoutSweepPort.needed(sweep({ trigger: 'react' }))).toBe(true);
  });

  it('never drops an un-maximize: its whole payload is work', () => {
    expect(layoutSweepPort.needed(sweep({ trigger: 'react', restore: { a: 'collapsed' } }))).toBe(true);
  });
});

describe('layoutSweepPort.plan — computed over the store', () => {
  it('reads the cards in RAIL order, so the plan agrees with Ctrl+1..9', () => {
    seed([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    for (const id of ['a', 'b', 'c']) place(id, 'collapsed');
    sessionStore.setLayout(withMode('grid'));
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' })).map((m) => m.cardId)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('an EMPTY restore reaches the sweeper AS a restore, and moves nothing (#818)', () => {
    // The seam this guards is one character wide. `restorableRungs` legitimately
    // returns `{}` when the whole snapshot has gone stale, and `applyLayout`
    // forwards it only because `{}` is TRUTHY. Tighten that to
    // `Object.keys(restore).length > 0` and the key vanishes, `plan` stops
    // treating it as the whole plan, and a grid switch re-expands the entire
    // workspace — #818 itself, back again. The contrast below is the assertion:
    // the same store, same trigger, with and without the empty map.
    seed([{ id: 'a' }, { id: 'b' }]);
    place('a', 'collapsed');
    place('b', 'hidden');
    sessionStore.setLayout(withMode('grid'));

    // grid's own switch wants every card expanded...
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' }))).toEqual([
      { cardId: 'a', rung: 'expanded' },
      { cardId: 'b', rung: 'expanded' },
    ]);
    // ...and an un-maximize carrying a fully-stale snapshot must do NOTHING.
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch', restore: {} }))).toEqual([]);
  });

  it('includes cards with no panel — a mode has to be able to bring one back', () => {
    seed([{ id: 'a' }]);
    place('a', 'hidden');
    sessionStore.setLayout(withMode('grid'));
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' }))).toEqual([
      { cardId: 'a', rung: 'expanded' },
    ]);
  });

  // issue 2326: Focus folded it as if it were open, and Grid then gave it a card
  it("leaves a project's PM alone that nobody has opened, also before it is put away", () => {
    const grid = fakeGrid();
    const planned = (mode: 'focus' | 'grid'): string[] => {
      sessionStore.setLayout(withMode(mode));
      return layoutSweepPort.plan({ ...sweep({ trigger: 'switch' }), api: grid.api }).map((m) => m.cardId);
    };
    sessionStore.setProjects([
      { id: 'p', name: 'p', commonDir: '/code/p/.git', primaryPath: '/code/p', worktrees: null, hiddenWorktrees: [], worktreeOrder: [], pms: ['pm'] } as unknown as RailProject,
    ]);
    try {
      sessionStore.setShowing('p');
      seed([
        { id: 'pm', folder: '/code/p', status: 'not-started' },
        { id: 'a', folder: '/code/p', status: 'working' },
      ]);
      grid.addGroups({ id: 'g' }, { id: 'h' });
      grid.addPanel('session-a', 'g');
      place('a', 'expanded');
      sessionStore.setActiveCard('a');
      // nothing is written about it yet, so it counts as expanded
      expect(sessionStore.getPresentation('pm')).toMatchObject({ ladder: 'expanded', unopened: false });
      expect(planned('focus')).toEqual([]);
      expect(planned('grid')).toEqual([]);
      sessionStore.setPresentation('pm', { ladder: 'hidden', unopened: true });
      expect(planned('grid')).toEqual([]);
      // opened by the user it is a card like any other, started or not
      sessionStore.setPresentation('pm', { ladder: 'expanded', unopened: false });
      grid.addPanel('session-pm', 'h');
      expect(planned('focus')).toEqual(['pm']);
    } finally {
      sessionStore.setProjects([]);
      sessionStore.setShowing(HOME);
    }
  });

  it('maps a status into `needsAttention` with the rail’s own vocabulary', () => {
    // queue mode keeps exactly the sessions a human has to move on. 'done' is
    // one of them (§5.8's completed-unreviewed state) and 'working' is not.
    seed([
      { id: 'a', status: 'done' },
      { id: 'b', status: 'working' },
    ]);
    place('a', 'expanded');
    place('b', 'expanded');
    sessionStore.setLayout(withMode('queue'));
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' }))).toEqual([
      { cardId: 'b', rung: 'collapsed' },
    ]);
  });

  // issue 2200: the attention reveal's two rules hold in queue mode as well
  describe('a worker of a PM session', () => {
    const pmJob = {
      cardId: 'pm',
      past: [],
      job: { id: 'j', state: 'running', items: [{ id: '1', title: 'x', stage: 'Working', sessions: [{ cardId: 'w', name: 'w', purpose: 'work' }] }] },
    } as unknown as PmRecord;
    const request = { requestId: 'r', sessionId: 'live-w', cardId: 'w', tool: 'Bash', input: {} } as unknown as PermissionRequestDto;
    beforeEach(() => {
      setPmRecord({ cardId: 'pm', record: pmJob });
      place('pm', 'collapsed');
      place('w', 'collapsed');
      sessionStore.setLayout(withMode('queue'));
    });
    afterEach(() => {
      resetPmRecordsForTest();
      sessionStore.removePendingPermission('r');
    });

    it('is not expanded by its own finished turn', () => {
      seed([{ id: 'pm', status: 'working' }, { id: 'w', status: 'done' }]);
      expect(layoutSweepPort.plan(sweep({ trigger: 'react' }))).toEqual([]);
    });

    const inGrid = (api: DockviewApi): never => ({ ...sweep({ trigger: 'react' }), api }) as never;
    it('asks: the PM session that shows it is expanded, and the worker when none does', () => {
      const { api } = fakeGrid(); // nothing open: the PM session gets a pane of its own
      seed([{ id: 'pm', status: 'working', liveId: 'live-pm' }, { id: 'w', status: 'needs-permission', liveId: 'live-w' }]);
      sessionStore.addPendingPermission(request);
      expect(layoutSweepPort.plan(inGrid(api))).toEqual([{ cardId: 'pm', rung: 'expanded' }]);
      seed([{ id: 'pm', status: 'ended', liveId: 'live-pm' }, { id: 'w', status: 'needs-permission', liveId: 'live-w' }]);
      expect(layoutSweepPort.plan(inGrid(api))).toEqual([{ cardId: 'w', rung: 'expanded' }]);
    });

    // review round 1: it folded the worker for a PM session that nobody could see
    it('asks: the worker is held up while its PM session is behind another tab, and let go once it is in front', () => {
      const grid = fakeGrid();
      grid.addGroups({ id: 'g' });
      const pm = grid.addPanel('session-pm', 'g');
      const mine = grid.addPanel('session-mine', 'g');
      place('pm', 'expanded');
      seed([
        { id: 'pm', status: 'working', liveId: 'live-pm' },
        { id: 'mine', status: 'working', liveId: 'live-mine' },
        { id: 'w', status: 'needs-permission', liveId: 'live-w' },
      ]);
      sessionStore.addPendingPermission(request);
      sessionStore.setActiveCard('mine');
      const rungOfWorker = (): string | undefined =>
        layoutSweepPort.plan(inGrid(grid.api)).find((m) => m.cardId === 'w')?.rung;
      front(mine);
      expect(rungOfWorker()).toBe('expanded');
      front(pm);
      expect(rungOfWorker()).toBeUndefined(); // it stays collapsed
      place('w', 'expanded');
      expect(rungOfWorker()).toBe('collapsed');
    });
  });

  // #1427 (Dan's call on it): a dismissed "waiting" is calm on every surface
  // since #1413, and the layout rules read the same derived value, so queue
  // mode stops holding the card up and focus mode may fold it.
  it('queue mode lets go of a finished session once its "waiting" is dismissed (#1427)', () => {
    seed([
      { id: 'a', status: 'done' },
      { id: 'b', status: 'working' },
    ]);
    place('a', 'expanded');
    place('b', 'expanded');
    sessionStore.setActiveCard('b');
    sessionStore.setLayout(withMode('queue'));
    // held up while it says "waiting"...
    expect(layoutSweepPort.plan(sweep({ trigger: 'react' }))).toEqual([]);
    // ...and folded like a calm session once it does not
    expect(sessionStore.dismissWait('a')).toBe(true);
    expect(layoutSweepPort.plan(sweep({ trigger: 'react' }))).toEqual([
      { cardId: 'a', rung: 'collapsed' },
    ]);
    // a folded dismissed card is not brought back by a queue switch either
    place('a', 'collapsed');
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' }))).toEqual([]);
  });

  it('the next turn re-arms it: a new `done` is held up again (#1427)', () => {
    seed([{ id: 'a', status: 'done' }, { id: 'b', status: 'working' }]);
    place('a', 'collapsed');
    place('b', 'expanded');
    sessionStore.setActiveCard('b');
    sessionStore.setLayout(withMode('queue'));
    sessionStore.dismissWait('a');
    expect(layoutSweepPort.plan(sweep({ trigger: 'react' }))).toEqual([]);
    // it takes a prompt (the dismissal is pruned), then finishes again
    seed([{ id: 'a', status: 'working' }, { id: 'b', status: 'working' }]);
    seed([{ id: 'a', status: 'done' }, { id: 'b', status: 'working' }]);
    expect(sessionStore.isWaitDismissed('a')).toBe(false);
    expect(layoutSweepPort.plan(sweep({ trigger: 'react' }))).toEqual([
      { cardId: 'a', rung: 'expanded' },
    ]);
  });

  it('focus mode no longer spares a dismissed finished session (#1427)', () => {
    seed([
      { id: 'a', status: 'done' },
      { id: 'b', status: 'working' },
    ]);
    place('a', 'expanded');
    place('b', 'expanded');
    sessionStore.setActiveCard('b');
    sessionStore.setLayout(withMode('focus'));
    expect(layoutSweepPort.plan(sweep({ trigger: 'react' }))).toEqual([]);
    sessionStore.dismissWait('a');
    expect(layoutSweepPort.plan(sweep({ trigger: 'react' }))).toEqual([
      { cardId: 'a', rung: 'collapsed' },
    ]);
  });

  it('an approval is never released: only `done` is dismissable (#1427)', () => {
    seed([
      { id: 'a', status: 'needs-permission' },
      { id: 'b', status: 'working' },
    ]);
    place('a', 'expanded');
    place('b', 'expanded');
    sessionStore.setActiveCard('b');
    sessionStore.setLayout(withMode('queue'));
    expect(sessionStore.dismissWait('a')).toBe(false);
    expect(layoutSweepPort.plan(sweep({ trigger: 'react' }))).toEqual([]);
  });

  it('spares a popped-out card: its rung change would close an OS window', () => {
    seed([{ id: 'a' }, { id: 'b' }]);
    place('a', 'expanded', true);
    place('b', 'expanded');
    sessionStore.setActiveCard('b');
    sessionStore.setLayout(withMode('focus'));
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' }))).toEqual([]);
  });

  it('feeds the active card through, so focus mode follows where you are', () => {
    seed([{ id: 'a' }, { id: 'b' }]);
    place('a', 'expanded');
    place('b', 'collapsed');
    sessionStore.setActiveCard('b');
    sessionStore.setLayout(withMode('focus'));
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' }))).toEqual([
      { cardId: 'b', rung: 'expanded' },
      { cardId: 'a', rung: 'collapsed' },
    ]);
  });

  it('a held maximize folds nothing when focus moves on (#813)', () => {
    // The owner's workspace, reduced: a maximize held on a card that is now
    // just a tab somewhere, two WORKING sessions, focus moving from one to the
    // other. Wired through the store exactly as App's reactive effect reads it.
    seed([
      { id: 'a', status: 'working' },
      { id: 'b', status: 'working' },
      { id: 'c', status: 'working' },
    ]);
    for (const id of ['a', 'b', 'c']) place(id, 'expanded');
    sessionStore.setLayout(withMaximized(DEFAULT_LAYOUT, 'a', { a: 'expanded', b: 'expanded', c: 'expanded' }));
    sessionStore.setActiveCard('c');
    expect(layoutSweepPort.plan(sweep({ trigger: 'react' }))).toEqual([]);
  });

  it('passes an un-maximize payload through verbatim', () => {
    seed([{ id: 'a' }, { id: 'b' }]);
    place('a', 'expanded');
    place('b', 'collapsed');
    sessionStore.setLayout(withMode('grid'));
    expect(
      layoutSweepPort.plan(sweep({ trigger: 'react', restore: { a: 'hidden', b: 'expanded' } }))
    ).toEqual([
      { cardId: 'b', rung: 'expanded' },
      { cardId: 'a', rung: 'hidden' },
    ]);
  });
});

// ── the card main has never heard of (#687) ─────────────────────────────────
//
// THIS IS THE ISSUE'S DONE-WHEN, at the seam where it is decidable. #686
// reported it and #606's spec wrote it into a comment: a card whose
// `sessions:create` was refused was in no session list, `layoutCards()` is
// built from the rail order, and `heldMaximize` honours a maximize only for a
// card that list holds — so the double-click reached `toggleMaximizeCard`, the
// store recorded the maximize, and the sweep then declined to do anything with
// it. Equally true of Ctrl+Shift+M, which is why it was never a header bug.
//
// The store gives such a card a row now, so the rest follows: it is in rail
// order, so it is in `layoutCards()`, so the maximize resolves.
describe('layoutSweepPort.plan — a card whose start was refused (#687)', () => {
  afterEach(() => {
    // the store is a singleton across this file, and `setSessions([])` in the
    // shared beforeEach does not reach the not-started half
    for (const id of ['ghost', 'a']) sessionStore.clearCardNotStarted(id);
  });

  it('is in the plan at all — rail order, and therefore `layoutCards()`', () => {
    seed([{ id: 'a' }]);
    sessionStore.markCardNotStarted({ id: 'ghost', title: 'ghost', folder: 'C:/p/ghost' });
    place('a', 'collapsed');
    place('ghost', 'collapsed');
    sessionStore.setLayout(withMode('grid'));
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' })).map((m) => m.cardId)).toEqual([
      'a',
      'ghost',
    ]);
  });

  it('MAXIMIZES: the workspace folds around it, which it would not do before', () => {
    seed([{ id: 'a' }]);
    sessionStore.markCardNotStarted({ id: 'ghost', title: 'ghost', folder: 'C:/p/ghost' });
    place('a', 'expanded');
    place('ghost', 'expanded');

    toggleMaximizeCard(noGrid, 'ghost');

    expect(sessionStore.getLayout().maximized).toBe('ghost');
    // ...and, unlike before, the sweep agrees: the neighbour folds away
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' }))).toEqual([
      { cardId: 'a', rung: 'collapsed' },
    ]);
  });

  it('and the pre-fix state, stated: an unlisted card is maximized by nobody', () => {
    // The control that makes the test above mean something. Same gesture, same
    // store, ONE difference — nothing told the store the card exists. The
    // maximize is recorded and `heldMaximize` resolves it to null, so the very
    // switch that folds 'a' above finds nothing to fold. That was the bug.
    seed([{ id: 'a' }]);
    place('a', 'expanded');
    place('ghost', 'expanded');

    toggleMaximizeCard(noGrid, 'ghost');

    expect(sessionStore.getLayout().maximized).toBe('ghost');
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' }))).toEqual([]);
  });

  it('does not give a card main DOES know about a second turn in the plan', () => {
    // the dedupe, seen from the layout end: two entries for one card would be
    // two moves against one panel, and two Ctrl+1..9 positions
    seed([{ id: 'a', status: 'suspended' }]);
    sessionStore.markCardNotStarted({ id: 'a', title: 'a', folder: 'C:/p/a' });
    place('a', 'collapsed');
    sessionStore.setLayout(withMode('grid'));
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' }))).toEqual([
      { cardId: 'a', rung: 'expanded' },
    ]);
  });
});

describe('the ladder breadcrumb (#813)', () => {
  // #813's log bundle could not say why a card had vanished: nothing in the
  // renderer wrote a line when one moved. The renderer console is forwarded
  // into switchboard.log, so these lines ARE the log bundle's answer.
  /** a grid with no panels: enough for a rung change to run end to end */
  const bare = { getPanel: () => undefined } as never;

  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    seed([{ id: 'a', status: 'working' }, { id: 'b', status: 'working' }]);
    place('a', 'expanded');
  });
  afterEach(() => {
    log.mockRestore();
    delete (window as unknown as { switchboard?: unknown }).switchboard;
  });

  it('a command says so, between which rungs', () => {
    setCardLadder(bare, 'a', 'hidden');
    expect(log).toHaveBeenCalledWith('[ladder] moving session-a: expanded → hidden (command)');
    expect(sessionStore.getPresentation('a').ladder).toBe('hidden');
  });

  it('a sweep names its trigger and mode — and a maximize, only on the switch that takes it', () => {
    sessionStore.setLayout(withMode('focus'));
    void layoutSweepPort.applyMove({ cardId: 'a', rung: 'hidden' }, { ...sweep({ trigger: 'react' }), api: bare });
    expect(log).toHaveBeenCalledWith('[ladder] moving session-a: expanded → hidden (layout sweep: react, focus mode)');

    place('a', 'expanded');
    sessionStore.setLayout(withMaximized(DEFAULT_LAYOUT, 'b', { a: 'expanded', b: 'expanded' }));
    void layoutSweepPort.applyMove({ cardId: 'a', rung: 'collapsed' }, { ...sweep({ trigger: 'switch' }), api: bare });
    expect(log).toHaveBeenCalledWith(
      '[ladder] moving session-a: expanded → collapsed (layout sweep: switch, grid mode, maximize)'
    );
    // a HELD maximize on a reactive pass is not what moved anything (#813)
    place('a', 'expanded');
    void layoutSweepPort.applyMove({ cardId: 'a', rung: 'collapsed' }, { ...sweep({ trigger: 'react' }), api: bare });
    expect(log).toHaveBeenLastCalledWith('[ladder] moving session-a: expanded → collapsed (layout sweep: react, grid mode)');
  });

  it('an un-maximize says it is a restore', () => {
    void layoutSweepPort.applyMove(
      { cardId: 'a', rung: 'hidden' },
      { ...sweep({ trigger: 'switch', restore: { a: 'hidden' } }), api: bare }
    );
    expect(log).toHaveBeenCalledWith('[ladder] moving session-a: expanded → hidden (layout sweep: un-maximize restore)');
  });

  it('writes nothing for a move that moves nothing', () => {
    place('a', 'collapsed');
    setCardLadder(bare, 'a', 'collapsed');
    expect(log).not.toHaveBeenCalled();
  });

  it('a real close says so, and runs the one list of forgets', () => {
    const closeCard = vi.fn(() => Promise.resolve());
    (window as unknown as { switchboard: unknown }).switchboard = { sessions: { closeCard } };
    sessionStore.setLayout(withMaximized(DEFAULT_LAYOUT, 'a', { a: 'expanded' }));
    forgetClosedCard('a');
    expect(log).toHaveBeenCalledWith('[dock] session-a closed — its record is forgotten');
    expect(closeCard).toHaveBeenCalledWith('a');
    // a witness from the list itself: the maximize held for it is gone
    expect(sessionStore.getLayout().maximized).toBeNull();
  });
});

describe('layoutSweepPort — the rest of the wiring', () => {
  it('aborts on teardown, and only on teardown', () => {
    expect(layoutSweepPort.aborted()).toBe(false);
    sessionStore.setTearingDown(true);
    expect(layoutSweepPort.aborted()).toBe(true);
  });

  it('fails open by reporting, not throwing', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom = new Error('no such group');
    expect(() => layoutSweepPort.onError(boom)).not.toThrow();
    expect(err).toHaveBeenCalledWith('[layout] sweep failed', boom);
    err.mockRestore();
  });
});

// ── fail-open: every layout verb survives a missing grid ─────────────────────

describe('a missing grid is never a crash', () => {
  it('no-ops instead of throwing', () => {
    // These all run from commands and keybindings, which fire whether or not a
    // grid happens to exist (during teardown, before onReady, in a popout).
    seed([{ id: 'a', status: 'idle' }]);
    expect(() => {
      applyLayout(null, 'switch');
      applyLayout(null, 'react', { a: 'collapsed' });
      setCardLadder(null, 'a', 'collapsed');
      setCardLadder(noGrid, '', 'collapsed');
      // awaitable since #581 (the chord announces the rung it reached), and the
      // no-grid path has to hand back a RESOLVED promise rather than throwing —
      // `void` here because this case is about the throw, not the value
      void stepCardLadder(null, 'a', 'down');
    }).not.toThrow();
  });

  it('never sweeps before the grid is ready, even with an api in hand', async () => {
    // The `gridReady` fence from the outside. `.not.toThrow()` would prove
    // nothing — the sweep runs in a promise and lib/layout-sweep catches — so
    // the api is a probe that records ANY property read: a sweep that got past
    // the fence would have to touch it to move a card.
    const touched: string[] = [];
    const probe = new Proxy(
      {},
      { get: (_t, prop) => void touched.push(String(prop)) }
    ) as never;

    sessionStore.setLayout(withMode('grid'));
    seed([{ id: 'a' }]);
    place('a', 'collapsed');
    applyLayout(probe, 'switch');
    await Promise.resolve();
    expect(touched).toEqual([]);
    // ...and the plan it declined to run was not empty, so the fence is what
    // stopped it rather than there being nothing to do
    expect(layoutSweepPort.plan(sweep({ trigger: 'switch' }))).not.toEqual([]);
  });
});

// ── #355: the ended overlay tells the truth about which of the two it is ─────
//
// The overlay itself needs a live dockview, so what is pinned here is the
// mapping `endedCopy` owns: which words go with which state, and that every key
// it can name is really in en.json — a typo there renders the raw key on screen
// and no type checks it.

/** The English behind a key `endedCopy` returned. Throws if it is not there. */
function copyText(key: string): string {
  const text = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en);
  if (typeof text !== 'string') throw new Error(`en.json has no string at "${key}"`);
  return text;
}

describe('endedCopy', () => {
  it('says a session that never started never started — and invents no exit code', () => {
    const copy = endedCopy({ kind: 'never-started' });
    expect(copy).toEqual({
      heading: 'grid.sessionNotStarted',
      detail: 'grid.notStartedHint',
      action: 'grid.tryAgain',
    });
    // The bug this issue is: the card used to read "Session ended — Exited
    // unexpectedly (code -1)" for a session that did neither. Assert on the
    // ENGLISH, not just the keys, so re-pointing a key at the old wording is red.
    const shown = `${copyText(copy.heading)} ${copyText(copy.detail)}`;
    expect(shown).not.toMatch(/\bended\b|\bexited\b|\bcode\b/i);
    // and it does not offer to "Restart" something that never ran
    expect(copyText(copy.action ?? '')).not.toMatch(/restart/i);
  });

  it('keeps the exit copy — with the real code — for a session that ran and died', () => {
    const copy = endedCopy({ kind: 'exited', code: 137, crashed: true });
    expect(copy).toEqual({
      heading: 'grid.sessionEnded',
      detail: 'grid.exitCrashed',
      detailVars: { code: 137 },
      action: 'grid.restart',
    });
    // the code is a real one off the exit event, and the string takes it
    expect(copyText(copy.detail)).toContain('{code}');
  });

  it('distinguishes a clean close from a crash', () => {
    const clean = endedCopy({ kind: 'exited', code: 0, crashed: false });
    expect(clean.detail).toBe('grid.exitClean');
    expect(clean.heading).toBe('grid.sessionEnded');
    expect(clean.action).toBe('grid.restart');
  });

  // Issue 1651: a crash of a session started with the person's own Claude
  // options names them, and the one Claude Code refused when it said; where to
  // take it out comes with a button when it is the setting.
  it('names the option Claude Code refused, and where to take it out (issue 1651)', () => {
    const fromSetting = endedCopy({
      kind: 'exited',
      code: 1,
      crashed: true,
      extraArgs: ['--brief', '--zz-nope'],
      refusedExtraArg: '--zz-nope',
    });
    expect(fromSetting).toEqual({
      heading: 'grid.sessionEnded',
      detail: 'grid.exitRefusedExtraArg',
      detailVars: { code: 1, option: '--zz-nope' },
      action: 'grid.restart',
      aiSettings: 'grid.openAiSettings',
    });
    expect(copyText(fromSetting.detail)).toContain('{option}');
    // one of the card's own, which main has already taken out: Restart works
    const dropped = endedCopy({
      kind: 'exited',
      code: 1,
      crashed: true,
      extraArgs: ['--zz-nope'],
      refusedExtraArg: '--zz-nope',
      refusedExtraArgDropped: true,
    });
    expect(dropped.detail).toBe('grid.exitRefusedExtraArgDropped');
    expect(dropped.aiSettings).toBeUndefined();
    // the CLI blamed none of them: they are still listed, as a lead
    const listed = endedCopy({ kind: 'exited', code: 3, crashed: true, extraArgs: ['--brief', '--chrome'] });
    expect(listed.detail).toBe('grid.exitExtraArgs');
    expect(listed.detailVars).toEqual({ code: 3, options: '--brief  --chrome' });
    // and an ordinary close says nothing about them
    expect(endedCopy({ kind: 'exited', code: 0, crashed: false, extraArgs: ['--brief'] }).detail).toBe(
      'grid.exitClean'
    );
  });

  it('names only keys that exist in en.json', () => {
    for (const ended of [
      { kind: 'never-started' },
      { kind: 'never-started', briefingExpired: { ai: 'Codex', from: 'App' } },
      { kind: 'never-started', briefingExpired: {} },
      { kind: 'never-started', pmStricter: { ai: 'My Own' } },
      { kind: 'never-started', pmStricter: { ai: 'My Own', pmGone: true } },
      { kind: 'never-started', pmStricter: { ai: 'My Own', pmLoose: true } },
      { kind: 'never-started', workerAiMissing: 'My Own' },
      { kind: 'never-started', pmAiMissing: 'My Own' },
      { kind: 'exited', code: 0, crashed: false },
      { kind: 'exited', code: -1, crashed: true },
      { kind: 'exited', code: 1, crashed: true, extraArgs: ['--x'] },
      { kind: 'exited', code: 1, crashed: true, extraArgs: ['--x'], refusedExtraArg: '--x' },
      { kind: 'exited', code: 1, crashed: true, refusedExtraArg: '--x', refusedExtraArgDropped: true },
    ] as const) {
      const copy = endedCopy(ended);
      for (const key of [copy.heading, copy.detail, copy.action, copy.redispatch, copy.aiSettings, copy.otherAi]) {
        if (key === undefined) continue;
        expect(copyText(key).length).toBeGreaterThan(0);
      }
    }
  });
});

// ── #358: the card's live region says what the card is showing ──────────────
//
// The REGION cannot be reached here (same live-dockview wall as the overlay),
// and its load-bearing property — that it exists, empty, before there is
// anything to put in it — is a DOM fact, so e2e owns that half. What is pinned
// here is the decision `overlaySaid` makes: whether there is anything to say,
// and which of the two overlays' words to say. Getting that wrong announces the
// suspended copy over a dead session's panel, which is worse than the silence
// this issue is fixing.

/** the render's own branch order, as a table: [live, suspended, ended] */
const exited = { kind: 'exited', code: 137, crashed: true } as const;
const notStarted = { kind: 'never-started' } as const;

describe('overlaySaid', () => {
  it('says nothing while a live card is just being a card', () => {
    expect(overlaySaid({ live: true, suspended: false, ended: null })).toBeNull();
  });

  it('says nothing for a card that is still resuming', () => {
    // no overlay is drawn in that branch either — only "Resuming…", which is
    // the ordinary boot and not an event
    expect(overlaySaid({ live: false, suspended: false, ended: null })).toBeNull();
  });

  it('announces a session that died, with its exit code', () => {
    const said = overlaySaid({ live: true, suspended: false, ended: exited });
    expect(said).toEqual({
      heading: 'grid.sessionEnded',
      detail: 'grid.exitCrashed',
      detailVars: { code: 137 },
    });
  });

  it('announces a session that never started, in ITS words', () => {
    const said = overlaySaid({ live: false, suspended: false, ended: notStarted });
    expect(said).toEqual({ heading: 'grid.sessionNotStarted', detail: 'grid.notStartedHint' });
    // the #355 lie, re-checked at the announcement seam: a screen-reader user
    // must not be told a session ended when none ever ran
    const spoken = `${copyText(said!.heading)} ${copyText(said!.detail)}`;
    expect(spoken).not.toMatch(/\bended\b|\bexited\b|\bcode\b/i);
  });

  it('announces a session that sleeps, and not as one that did not start or ended (issue 2377)', () => {
    const said = overlaySaid({ live: false, suspended: false, ended: { kind: 'never-started', asleep: true } })!;
    expect(said).toEqual({ heading: 'asleep.title', detail: 'asleep.body' });
    expect(copyText(said.heading)).toBe('This session is sleeping');
  });

  it('announces suspension — the other overlay #358 audited', () => {
    expect(overlaySaid({ live: false, suspended: true, ended: null })).toEqual({
      heading: 'grid.suspended',
      detail: 'grid.suspendedHint',
    });
  });

  it('says of a closed PM that the PM is closed (issue 2380)', () => {
    const said = overlaySaid({ live: false, suspended: true, ended: null, pm: true });
    expect(`${copyText(said!.heading)}. ${copyText(said!.detail)}`).toMatch(/^This PM is closed\. /);
  });

  it('never contradicts the branch that is actually drawn', () => {
    // suspended is ignored while the card is live: that branch renders the
    // views, not the suspended panel
    expect(overlaySaid({ live: true, suspended: true, ended: null })).toBeNull();
    // ...and the ended panel is drawn OVER them, so it still wins
    expect(overlaySaid({ live: true, suspended: true, ended: exited })?.heading).toBe(
      'grid.sessionEnded'
    );
    // once the card is not live, `suspended` is the branch the render picks
    // FIRST — the region must follow it, not the stale `ended`
    expect(overlaySaid({ live: false, suspended: true, ended: exited })?.heading).toBe(
      'grid.suspended'
    );
  });

  it('names only keys that exist in en.json', () => {
    for (const card of [
      { live: true, suspended: false, ended: exited },
      { live: false, suspended: false, ended: notStarted },
      { live: false, suspended: true, ended: null },
    ]) {
      const said = overlaySaid(card)!;
      expect(said).not.toBeNull();
      for (const key of [said.heading, said.detail]) {
        expect(copyText(key).length).toBeGreaterThan(0);
      }
    }
  });
});

// ── #292: a card whose popout window died comes home ─────────────────────────
//
// The DECISIONS are lib/popout-rescue's and are pinned there. What is pinned
// here is everything the rescue does to the workspace and to the store: the
// dead panel goes, the session is suspended the way a clean close suspends it,
// and a NEW panel is built. That last one is the load-bearing part and the
// reason the fake below models `removePanel`/`addPanel` rather than a move —
// a rescued card that was carried back from the destroyed window renders
// perfectly and answers no clicks, so "it is in the grid" is not the property
// worth asserting; "it was built again" is.
//
// A real DockviewApi cannot be had in jsdom, which is the wall the rest of this
// file lives behind.

interface FakeGroup {
  id: string;
  panels: FakePanel[];
  element: HTMLElement;
  api: {
    location: { type: string; getWindow?: () => Window | null };
    isVisible: boolean;
    setVisible: (v: boolean) => void;
  };
}
interface FakePanel {
  id: string;
  group: FakeGroup;
  focus: () => void;
  api: {
    location: { type: string; getWindow?: () => Window | null };
    moveTo: (opts: { group: FakeGroup; index?: number }) => void;
  };
}
interface GroupSpec {
  id: string;
  type?: string;
  win?: Window | null;
  /** a dock-back husk is a grid group that is EMPTY and hidden (#434/#558) */
  hidden?: boolean;
  /** registered with dockview but in no document — a popout mid-restore (#558) */
  detached?: boolean;
}

/** a group's element: in the document (a real slot) or merely created (#558) */
function makeElement(detached?: boolean): HTMLElement {
  const el = document.createElement('div');
  if (!detached) document.body.appendChild(el);
  return el;
}

function fakeGrid(): {
  api: DockviewApi;
  addGroups: (...specs: GroupSpec[]) => void;
  addPanel: (id: string, groupId: string) => FakePanel;
  /** panel ids currently in the grid, in order */
  ids: () => string[];
  /** panel ids this run of the rescue CREATED */
  built: string[];
  /** panel ids this run of the rescue removed */
  removed: string[];
  /** which group a panel is sitting in right now */
  groupOf: (panelId: string) => string | undefined;
} {
  const groups: FakeGroup[] = [];
  let panels: FakePanel[] = [];
  const built: string[] = [];
  const removed: string[] = [];
  let seq = 0;
  const makeGroup = (spec: GroupSpec): FakeGroup => {
    const g: FakeGroup = {
      id: spec.id,
      panels: [],
      // `captureSlots` asks whether the group is really in a document — a saved
      // popout is rebuilt as a DETACHED group that claims to be a grid one, so
      // an element that is merely created is the mid-restore case and one in
      // the body is a real slot.
      element: makeElement(spec.detached),
      api: {
        location:
          spec.type === 'popout'
            ? { type: 'popout', getWindow: () => spec.win ?? null }
            : { type: spec.type ?? 'grid' },
        isVisible: !spec.hidden,
        setVisible: (v: boolean) => {
          g.api.isVisible = v;
        },
      },
    };
    groups.push(g);
    return g;
  };
  const attach = (id: string, g: FakeGroup): FakePanel => {
    const p: FakePanel = {
      id,
      group: g,
      focus: () => {},
      // `location` is READ THROUGH the group, not copied off it: a moved panel
      // whose location still says `popout` would make the dock-back tests pass
      // for the wrong reason.
      api: {
        get location() {
          return p.group.api.location;
        },
        moveTo: ({ group, index }: { group: FakeGroup; index?: number }) => {
          p.group.panels = p.group.panels.filter((x) => x !== p);
          p.group = group;
          if (typeof index === 'number' && index >= 0) group.panels.splice(index, 0, p);
          else group.panels.push(p);
        },
      },
    };
    g.panels.push(p);
    panels.push(p);
    return p;
  };
  const api = {
    get panels(): FakePanel[] {
      return [...panels];
    },
    get groups(): FakeGroup[] {
      return [...groups];
    },
    getPanel: (id: string): FakePanel | undefined => panels.find((p) => p.id === id),
    addGroup: (): FakeGroup => makeGroup({ id: `new-${++seq}` }),
    addPanel: (opts: { id: string; position?: { referenceGroup?: FakeGroup } }): FakePanel => {
      built.push(opts.id);
      return attach(opts.id, opts.position?.referenceGroup ?? makeGroup({ id: `new-${++seq}` }));
    },
    removePanel: (panel: FakePanel): void => {
      removed.push(panel.id);
      panel.group.panels = panel.group.panels.filter((x) => x !== panel);
      panels = panels.filter((x) => x !== panel);
    },
  };
  return {
    api: api as unknown as DockviewApi,
    addGroups: (...specs: GroupSpec[]) => specs.forEach(makeGroup),
    groupOf: (panelId: string) => panels.find((p) => p.id === panelId)?.group.id,
    addPanel: (id: string, groupId: string) => attach(id, groups.find((x) => x.id === groupId)!),
    ids: () => panels.map((p) => p.id),
    built,
    removed,
  };
}

/** Bring a stand-in panel to the front of its pane, as dockview answers for it. */
function front(p: FakePanel): void {
  (p.group as unknown as { activePanel: FakePanel }).activePanel = p;
  for (const x of p.group.panels) (x.api as unknown as { isVisible: boolean }).isVisible = x === p;
}

// issue 2200, review round 1: a PM session comes forward for its worker only
// when the user SEES it then. The reveal and queue mode both ask this.
describe('would the user see this card, brought back now?', () => {
  const focusedWin = { closed: false, document: { hasFocus: () => true } } as unknown as Window;
  const behindWin = { closed: false, document: { hasFocus: () => false } } as unknown as Window;
  const slot = (groupId: string, location: 'grid' | 'popout' = 'grid', box?: object): void =>
    sessionStore.setPresentation('pm', { slot: { groupId, index: 0, location, ...(box ? { box } : {}) } as never });
  const both = (api: DockviewApi): [boolean, boolean] => [cardWouldShow(api, 'pm', false), cardWouldShow(api, 'pm', true)];
  afterEach(() => sessionStore.forgetPresentation('pm'));

  it('on screen it is seen; behind another tab only when it takes the focus', () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'g' });
    const pm = grid.addPanel('session-pm', 'g');
    const other = grid.addPanel('session-x', 'g');
    place('pm', 'expanded');
    front(pm);
    expect(cardOnScreen(grid.api, 'pm')).toBe(true);
    expect(both(grid.api)).toEqual([true, true]);
    front(other);
    expect(cardOnScreen(grid.api, 'pm')).toBe(false);
    expect(both(grid.api)).toEqual([false, true]);
  });

  it('in a window of its own only while that window has the keyboard, and there too only in front', () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'back', type: 'popout', win: behindWin }, { id: 'here', type: 'popout', win: focusedWin });
    place('pm', 'expanded', true);
    const pm = grid.addPanel('session-pm', 'back');
    front(pm);
    expect(both(grid.api)).toEqual([false, false]); // behind, or minimized: focus inside it shows nothing
    grid.api.removePanel(pm as never);
    const again = grid.addPanel('session-pm', 'here');
    const other = grid.addPanel('session-x', 'here');
    front(again);
    expect(both(grid.api)).toEqual([true, true]);
    front(other);
    expect(both(grid.api)).toEqual([false, true]);
  });

  it('may be looked at in a window of its own, whether that has the keyboard or not, and not behind another tab (issue 2377)', () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'back', type: 'popout', win: behindWin }, { id: 'main' });
    place('pm', 'expanded', true);
    const pm = grid.addPanel('session-pm', 'back');
    front(pm);
    expect([cardOnScreen(grid.api, 'pm'), cardShown(grid.api, 'pm')]).toEqual([false, true]);
    const w = grid.addPanel('session-w', 'main');
    front(w);
    expect(cardShown(grid.api, 'w')).toBe(true);
    front(grid.addPanel('session-x', 'main'));
    expect(cardShown(grid.api, 'w')).toBe(false);
    expect(cardShown(grid.api, 'nobody')).toBe(false);
    expect(cardShown(null, 'w')).toBe(false);
  });

  it('the question about closing names the messages nobody has read, all of them, and says nothing when there are none', () => {
    seed([{ id: 'a', unread: { count: 2 } }, { id: 'b', unread: { count: 1, yours: true } }, { id: 'c' }]);
    const t = (key: string, v: { count: number }): string => `${key} ${v.count}`;
    expect(unreadLost(t, ['a', 'b', 'c'])).toBe(' grid.closeUnread 3');
    expect(unreadLost(t, ['c'])).toBe('');
  });

  it('one in a window of its own counts also behind another tab there: that window may stand on a second screen (issue 2377)', () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'own', type: 'popout', win: behindWin });
    place('w', 'expanded', true);
    grid.addPanel('session-w', 'own');
    front(grid.addPanel('session-x', 'own'));
    expect(cardShown(grid.api, 'w')).toBe(true);
    place('w', 'expanded', false);
    expect(cardShown(grid.api, 'w')).toBe(false);
  });

  it('put away: behind what is in front of its old pane, and in view when that pane is blank or gone', () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'g' }, { id: 'back', type: 'popout', win: behindWin });
    place('pm', 'collapsed');
    slot('g');
    expect(both(grid.api)).toEqual([true, true]); // a blank pane
    front(grid.addPanel('session-x', 'g'));
    expect(both(grid.api)).toEqual([false, true]);
    slot('gone');
    expect(both(grid.api)).toEqual([true, true]); // it gets a pane of its own
    slot('back');
    expect(both(grid.api)).toEqual([false, false]); // its old pane is in a window that is behind
  });

  it('that would open a window of its own is not for somebody who is not to be moved', () => {
    const grid = fakeGrid();
    place('pm', 'hidden');
    slot('gone', 'popout', { left: 0, top: 0, width: 400, height: 300 });
    expect(both(grid.api)).toEqual([false, true]);
  });

  it('in the tab stack: by the pane it goes home to, and in view when it needs a new one', () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'home' }, { id: 'stack' });
    front(grid.addPanel('session-x', 'home'));
    grid.addPanel('session-pm', 'stack');
    front(grid.addPanel('session-y', 'stack'));
    place('pm', 'tabbed');
    place('y', 'tabbed');
    slot('home');
    expect(both(grid.api)).toEqual([false, true]);
    slot('stack'); // the stack is its home: it gets a pane of its own
    expect(both(grid.api)).toEqual([true, true]);
    sessionStore.forgetPresentation('y');
  });

  // review round 2: sessions that shared a pane come back TOGETHER, so the
  // second one is a tab behind the first and not in a new pane of its own
  it('put away, its old pane gone: behind the session it shared that with, when that one came back first', async () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'g' });
    front(grid.addPanel('session-y', 'g')); // what the user is looking at
    stubBridge([{ cardId: 'x' }, { cardId: 'pm' }]);
    const shared = { slot: { groupId: 'shared-and-gone', index: 0, location: 'grid' } as never };
    for (const id of ['x', 'pm']) {
      place(id, 'collapsed');
      sessionStore.setPresentation(id, shared);
    }
    expect(both(grid.api)).toEqual([true, true]); // it would be the first: a new pane
    await revealCardPanel(grid.api, 'x', false);
    const pane = grid.groupOf('session-x');
    expect(pane).toMatch(/^new-/);
    front(grid.api.getPanel('session-x') as unknown as FakePanel);
    expect(both(grid.api)).toEqual([false, true]);
    await revealCardPanel(grid.api, 'pm', false);
    expect(grid.groupOf('session-pm')).toBe(pane); // as foretold
    sessionStore.forgetPresentation('x');
  });

  it('is what a reveal then does: a pane with something in front keeps it, an old pane that is gone is made again', async () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'g' });
    front(grid.addPanel('session-x', 'g'));
    stubBridge([{ cardId: 'pm' }]);
    place('pm', 'collapsed');
    slot('g');
    await revealCardPanel(grid.api, 'pm', false);
    expect(grid.groupOf('session-pm')).toBe('g'); // a tab behind session-x, as foretold
    grid.api.removePanel(grid.api.getPanel('session-pm')!);
    place('pm', 'collapsed');
    slot('gone');
    await revealCardPanel(grid.api, 'pm', false);
    expect(grid.groupOf('session-pm')).toMatch(/^new-/);
  });
});

const deadWindow = { closed: true } as unknown as Window;
const liveWindow = { closed: false } as unknown as Window;

/** the bridge calls a rescue makes: the card record it rebuilds from, and the
 *  suspend it asks main for. `groupId` is #503's half — the same `cards()` read
 *  answers the E12-02 clustering lookup. */
function stubBridge(
  cards: Array<{ cardId: string; groupId?: string | null }>
): { dropped: string[] } {
  const dropped: string[] = [];
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: {
      cards: () => Promise.resolve(cards.map((c) => ({ ...c, title: c.cardId, folder: '/tmp/x' }))),
      dropLive: (cardId: string) => {
        dropped.push(cardId);
        return Promise.resolve();
      },
    },
  };
  return { dropped };
}

/** let the reveal's `await sessions.cards()` land */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('rescueStrandedPopouts (#292)', () => {
  let said: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    said = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    said.mockRestore();
    delete (window as unknown as { switchboard?: unknown }).switchboard;
  });

  it('takes the dead panel away and builds the card again', async () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'pop1', type: 'popout', win: deadWindow });
    grid.addPanel('session-a', 'pop1');
    const bridge = stubBridge([{ cardId: 'a' }]);

    rescueStrandedPopouts(grid.api);
    await settle();

    // REBUILT, not moved — a carried-back card is a card with no listeners
    expect(grid.removed).toEqual(['session-a']);
    expect(grid.built).toEqual(['session-a']);
    expect(grid.ids()).toEqual(['session-a']);
    // ...and suspended, exactly as a clean close leaves it
    expect(sessionStore.getPresentation('a').suspended).toBe(true);
    expect(sessionStore.getPresentation('a').poppedOut).toBe(false);
    expect(bridge.dropped).toEqual(['a']);
    expect(said).toHaveBeenCalledWith(expect.stringContaining('session-a'));
  });

  it('leaves a LIVE popout completely alone', async () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'pop1', type: 'popout', win: liveWindow });
    grid.addPanel('session-a', 'pop1');
    const bridge = stubBridge([{ cardId: 'a' }]);

    rescueStrandedPopouts(grid.api);
    await settle();

    expect(grid.removed).toEqual([]);
    expect(grid.built).toEqual([]);
    expect(sessionStore.getPresentation('a').suspended).toBe(false);
    expect(bridge.dropped).toEqual([]);
  });

  it('rescues every card the dead window was holding', async () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'pop1', type: 'popout', win: deadWindow });
    grid.addPanel('session-a', 'pop1');
    grid.addPanel('session-b', 'pop1');
    const bridge = stubBridge([{ cardId: 'a' }, { cardId: 'b' }]);

    rescueStrandedPopouts(grid.api);
    await settle();

    expect(grid.built.sort()).toEqual(['session-a', 'session-b']);
    expect(bridge.dropped.sort()).toEqual(['a', 'b']);
  });

  it('drops a derived tab instead of rebuilding it beside the card', async () => {
    // a diff tab dragged into the popout has no record and no state: it is
    // rebuilt from the card's Changes tab the next time it is asked for
    const grid = fakeGrid();
    grid.addGroups({ id: 'pop1', type: 'popout', win: deadWindow });
    grid.addPanel('diff-a', 'pop1');
    stubBridge([{ cardId: 'a' }]);

    rescueStrandedPopouts(grid.api);
    await settle();

    expect(grid.removed).toEqual(['diff-a']);
    expect(grid.built).toEqual([]);
  });

  /** an editor in a dead window, with unsaved text; removal forgets it, as the grid does */
  function strandEditor(path: string, others: string[] = []) {
    resetDocumentPanels();
    resetBuffers();
    const ids = [path, ...others].map((p) => planDocumentOpen(p).id);
    const grid = fakeGrid();
    grid.addGroups({ id: 'pop1', type: 'popout', win: deadWindow }, { id: 'g1' });
    grid.addPanel(ids[0], 'pop1');
    ids.slice(1).forEach((id) => grid.addPanel(id, 'g1'));
    const remove = grid.api.removePanel.bind(grid.api);
    grid.api.removePanel = (p) => {
      remove(p);
      closeBuffer(p.id);
    };
    const buffer = openBuffer(ids[0], {
      path,
      root: '/p',
      version: { mtimeMs: 1, size: 3, hash: 'h' },
      text: 'one',
      encoding: 'utf-8',
      bom: false,
    });
    return { grid, buffer, id: ids[0] };
  }

  it('brings an editor with unsaved text home, on the same text (issue 2091)', async () => {
    const { grid, buffer, id } = strandEditor('/p/a.txt');
    stubBridge([]);
    buffer.setFormat('utf-8', true);
    rescueStrandedPopouts(grid.api);
    await settle();
    expect(grid.removed).toEqual([id]);
    expect(grid.built).toHaveLength(1);
    const [home] = grid.built;
    expect(home).not.toBe(id);
    expect(bufferOf(home)).toBe(buffer);
    expect(buffer.dirty).toBe(true);
    // opening that file again finds this tab
    expect(planDocumentOpen('/p/a.txt')).toMatchObject({ action: 'focus', id: home });
  });

  it('...beside another tab already on the same file, never in its place', async () => {
    // the stranded panel followed a link to b.txt, which has a tab of its own
    const { grid, buffer } = strandEditor('/p/a.txt', ['/p/b.txt']);
    stubBridge([]);
    buffer.loaded = { ...buffer.loaded, path: '/p/b.txt' };
    buffer.setFormat('utf-8', true);
    const other = documentPanels()[1].id;
    rescueStrandedPopouts(grid.api);
    await settle();
    const [home] = grid.built;
    expect(home).not.toBe(other);
    expect(bufferOf(home)).toBe(buffer);
    expect(grid.ids().sort()).toEqual([other, home].sort());
  });

  it('...and lets one with nothing unsaved go', async () => {
    const { grid, id } = strandEditor('/p/a.txt');
    stubBridge([]);
    rescueStrandedPopouts(grid.api);
    await settle();
    expect(grid.removed).toEqual([id]);
    expect(grid.built).toEqual([]);
    expect(bufferOf(id)).toBeUndefined();
  });

  it('does nothing at all in an ordinary workspace', async () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'g1' });
    grid.addPanel('session-a', 'g1');
    const bridge = stubBridge([{ cardId: 'a' }]);

    rescueStrandedPopouts(grid.api);
    await settle();

    expect(grid.removed).toEqual([]);
    expect(grid.built).toEqual([]);
    expect(bridge.dropped).toEqual([]);
  });

  it('keeps its hands off during teardown and during a layout restore', async () => {
    // Both are moments when dockview's popout state is mid-flight and the
    // layout is about to be written: a rescue then would save the workspace
    // WITHOUT the popout the user should get back next launch.
    for (const flag of ['tearing-down', 'restoring'] as const) {
      const grid = fakeGrid();
      grid.addGroups({ id: 'pop1', type: 'popout', win: deadWindow });
      grid.addPanel('session-a', 'pop1');
      stubBridge([{ cardId: 'a' }]);
      if (flag === 'tearing-down') sessionStore.setTearingDown(true);
      else sessionStore.setRestoringLayout(true);

      rescueStrandedPopouts(grid.api);
      await settle();

      expect(grid.removed, flag).toEqual([]);
      expect(sessionStore.getPresentation('a').suspended, flag).toBe(false);
      sessionStore.setTearingDown(false);
      sessionStore.setRestoringLayout(false);
    }
  });

  it('survives a card it cannot rescue, and rescues the next one', async () => {
    // fail-open, and the loop continues: one card that cannot be rebuilt must
    // not cost the others their rescue
    const grid = fakeGrid();
    grid.addGroups({ id: 'pop1', type: 'popout', win: deadWindow });
    grid.addPanel('session-a', 'pop1');
    grid.addPanel('session-b', 'pop1');
    stubBridge([{ cardId: 'a' }, { cardId: 'b' }]);
    const real = grid.api.removePanel.bind(grid.api);
    let first = true;
    (grid.api as unknown as { removePanel: (p: unknown) => void }).removePanel = (p) => {
      if (first) {
        first = false;
        throw new Error('detached');
      }
      (real as (p: unknown) => void)(p);
    };
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => rescueStrandedPopouts(grid.api)).not.toThrow();
    await settle();

    expect(grid.built).toEqual(['session-b']);
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });

  it('never lets a broken grid throw into the microtask that calls it', () => {
    // the registry wraps its listeners in a try; the deferral that makes this
    // rescue safe to run also puts it OUTSIDE that protection, so it has to
    // carry its own — a disposed dockview is a read this can really make
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hostile = {
      get panels(): never {
        throw new Error('disposed');
      },
    } as unknown as DockviewApi;

    expect(() => rescueStrandedPopouts(hostile)).not.toThrow();

    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });

  it('is a no-op with no grid at all', () => {
    expect(() => rescueStrandedPopouts(null)).not.toThrow();
  });
});

// ── ⤡ PUTS A CARD BACK WHERE IT CAME FROM (#558) ────────────────────────────
//
// The owner's repro in four lines: pop A out, start B inside that window (#531),
// dock A back, dock B back — and B landed in A's old slot while A was left in
// somebody else's group. One popout window carries ONE dock-back reference, the
// group it was torn from, and every card in it inherited that on the way home.
//
// What is pinned here is the DESTINATION, which is the whole of the fix: the
// decision (`homeGroupId`) is unit-tested in lib/dock-slot, the ordering and
// the aliveness are e2e's in `popout-dock-back.spec.ts`, and this is the layer
// between — `popOutCardPanel` reading a card's remembered home and choosing a
// group with it. The window-close half cannot be modelled here (a fake window
// does not tear a document down) and is deliberately not tried.
describe('docking a card back — where it lands (#558)', () => {
  const popoutWin = { closed: false, close: () => {} } as unknown as Window;

  afterEach(() => {
    for (const id of ['a', 'b', 'c']) sessionStore.forgetPresentation(id);
  });

  it('sends a card home to its OWN slot, reviving the husk it left', () => {
    // A is out in a window it shares with C, so ⤡ moves the panel rather than
    // closing the window. Its slot survives as the empty hidden group dockview
    // left behind — that husk IS the slot, and it must come back on screen.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left', hidden: true }, { id: 'g-right' }, { id: 'pop', type: 'popout', win: popoutWin });
    grid.addPanel('session-b', 'g-right');
    grid.addPanel('session-a', 'pop');
    grid.addPanel('session-c', 'pop');
    sessionStore.setPresentation('a', { home: { groupId: 'g-left', index: 0, location: 'grid' } });

    popOutCardPanel(grid.api, 'a');

    expect(grid.groupOf('session-a')).toBe('g-left');
    expect(grid.api.groups.find((g) => g.id === 'g-left')?.api.isVisible).toBe(true);
    // ...and it did NOT join the first visible group it could find, which is
    // what the bug looked like from the outside: A abandoning its own half of
    // the screen for whatever else happened to be on it
    expect(grid.groupOf('session-b')).toBe('g-right');
  });

  it('a card born in the popout has no slot to claim, so it takes the ordinary one', () => {
    // C is #531's card: created inside A's window, never in the grid, no home.
    // The reference it would otherwise inherit is A's — the bug. `sessionCardHome`
    // is where a brand new session lands, which is the right answer for a card
    // that is, as far as the grid is concerned, brand new.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left', hidden: true }, { id: 'g-right' }, { id: 'pop', type: 'popout', win: popoutWin });
    grid.addPanel('session-b', 'g-right');
    grid.addPanel('session-a', 'pop');
    grid.addPanel('session-c', 'pop');

    popOutCardPanel(grid.api, 'c');

    expect(grid.groupOf('session-c')).toBe('g-right');
    // A's slot is untouched — still empty, still hidden, still A's
    expect(grid.api.groups.find((g) => g.id === 'g-left')?.api.isVisible).toBe(false);
  });

  it('refuses a home that has become the document area', () => {
    // #462/#501 hold even for the card's own former group: a session never
    // displaces what you are reading.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left' }, { id: 'g-right' }, { id: 'pop', type: 'popout', win: popoutWin });
    grid.addPanel('doc-1', 'g-left');
    grid.addPanel('session-b', 'g-right');
    grid.addPanel('session-a', 'pop');
    grid.addPanel('session-c', 'pop');
    sessionStore.setPresentation('a', { home: { groupId: 'g-left', index: 0, location: 'grid' } });

    popOutCardPanel(grid.api, 'a');

    expect(grid.groupOf('session-a')).toBe('g-right');
  });

  it('falls back when the slot is gone, and never rewrites the session’s group', () => {
    // The group A remembers was closed while it was away. And whichever branch
    // it takes, the move must not read as a user drag: E12-04 would adopt the
    // destination's membership, which for an empty slot means erasing A's.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-right' }, { id: 'pop', type: 'popout', win: popoutWin });
    grid.addPanel('session-b', 'g-right');
    grid.addPanel('session-a', 'pop');
    grid.addPanel('session-c', 'pop');
    sessionStore.setPresentation('a', { home: { groupId: 'g-vanished', index: 0, location: 'grid' } });
    const a = grid.api.getPanel('session-a')!;
    let movingDuringMove = false;
    // `.bind(a.api)` and not a bare `const moveTo = a.api.moveTo`: dockview
    // declares `moveTo` as a method, so carrying the original around as a
    // loose reference drops the receiver it is allowed to want
    // (`unbound-method`, #255 T4). The fake behind this api does not use
    // `this`, so this is the same call today and the correct one if the real
    // DockviewApi is ever put underneath the test.
    const moveTo = a.api.moveTo.bind(a.api);
    a.api.moveTo = (opts) => {
      movingDuringMove = sessionStore.isMoving('a');
      moveTo(opts);
    };

    popOutCardPanel(grid.api, 'a');

    expect(grid.groupOf('session-a')).toBe('g-right'); // the ordinary rules
    expect(movingDuringMove).toBe(true);
    expect(sessionStore.isMoving('a')).toBe(false); // ...and cleared after
  });
});

// ── WHAT COUNTS AS A CARD'S HOME (#558) ─────────────────────────────────────
//
// `captureSlots` banks two records per card on every layout change: `slot`,
// which is where it is NOW, and `home`, which is the grid slot ⤡ brings it back
// to. The difference between them is the whole reason the dock-back can be
// fixed at all, and both of the rules below were bugs before they were tests —
// the second one was measured: without it, quitting with a card popped out lost
// its slot on the next launch.
describe('captureSlots — what counts as a card’s home (#558)', () => {
  afterEach(() => sessionStore.forgetPresentation('a'));

  it('banks the grid slot as home, and a popout never overwrites it', () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left' }, { id: 'pop', type: 'popout', win: liveWindow });
    grid.addPanel('session-a', 'g-left');

    captureSlots(grid.api);
    expect(sessionStore.getPresentation('a').home).toEqual({
      groupId: 'g-left',
      index: 0,
      location: 'grid',
    });

    // now it goes out into a window. `slot` follows it — that is how a reveal
    // finds the monitor again — and `home` must not: a card in another OS
    // window has not moved house, it has gone out.
    grid.api.getPanel('session-a')!.api.moveTo({
      group: grid.api.groups.find((g) => g.id === 'pop')!,
    });
    captureSlots(grid.api);
    expect(sessionStore.getPresentation('a').slot?.location).toBe('popout');
    expect(sessionStore.getPresentation('a').home?.groupId).toBe('g-left');
  });

  it('refuses a group that is in no document — the popout mid-restore', () => {
    // dockview rebuilds a saved popout as an ordinary group and only makes it a
    // popout ~100ms later, so for that window it is a grid group holding the
    // card and it is not a slot at all: its OS window does not exist yet.
    // Writing it would REPLACE the home the blob just restored, and nothing
    // would put that back — `slot` self-corrects on the next layout change,
    // `home` is only ever written from the grid.
    const grid = fakeGrid();
    grid.addGroups({ id: 'restoring', detached: true });
    grid.addPanel('session-a', 'restoring');
    sessionStore.setPresentation('a', {
      home: { groupId: 'g-real', index: 0, location: 'grid' },
    });

    captureSlots(grid.api);

    expect(sessionStore.getPresentation('a').home?.groupId).toBe('g-real');
    expect(sessionStore.getPresentation('a').slot?.groupId).toBe('restoring');
  });
});

// ── WHERE A CLOSING POPOUT'S CARDS END UP (#656, #657) ──────────────────────
//
// #558 fixed the ⤡ we drive ourselves. dockview drives the rest: it hands EVERY
// member of a closing window back through ONE reference — the group the window
// was torn from — so the card that did not tear it off is handed a slot it
// never earned. `settleDockedBackCards` is the correction, and it runs AFTER
// the panel is safely in the grid, because moving the last panel OUT of a
// popout group is the move that kills the card's DOM (#564's lesson, twice
// documented at the source).
//
// WHAT THESE TESTS CANNOT SEE, and it is the load-bearing half: the ORDER of
// `onDidLocationChange` and `onDidRemovePopoutGroup`, which is what tells a
// dockview return from a user drag. `noteCardCameHome` stands in for the first
// here; the real thing is pinned in `popout-dock-back.spec.ts`.
describe('settling a card a closing popout handed back (#656/#657)', () => {
  /** the microtask the settle defers into */
  const flush = (): Promise<void> => Promise.resolve();

  afterEach(() => {
    for (const id of ['a', 'b', 'c']) sessionStore.forgetPresentation(id);
    // the settle drains its own note; this clears one a failing assertion
    // stranded, so the next test cannot inherit it
    settleDockedBackCards(fakeGrid().api);
  });

  it('leaves a card in the slot dockview gave it when that slot is its OWN', async () => {
    // The ordinary lone round trip: the card that tore the window off comes
    // home to the group it left, dockview's reference and its `home` agree, and
    // the correction must cost that case nothing.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left' }, { id: 'g-right' });
    grid.addPanel('session-a', 'g-left');
    grid.addPanel('session-b', 'g-right');
    sessionStore.setPresentation('a', { home: { groupId: 'g-left', index: 0, location: 'grid' } });

    noteCardCameHome('a');
    settleDockedBackCards(grid.api);
    await flush();

    expect(grid.groupOf('session-a')).toBe('g-left');
  });

  it('leaves a card that arrived BESIDE somebody where it is', async () => {
    // #558's rule for a card with no claim: a tab beside the card that owns
    // that half rather than instead of it. Nothing to correct.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left' }, { id: 'g-right' });
    grid.addPanel('session-a', 'g-left');
    grid.addPanel('session-c', 'g-left');
    grid.addPanel('session-b', 'g-right');

    noteCardCameHome('c');
    settleDockedBackCards(grid.api);
    await flush();

    expect(grid.groupOf('session-c')).toBe('g-left');
  });

  it('moves a popout-born card OUT of the slot it inherited', async () => {
    // #657 itself. C was created inside A's window (#531) and never had a grid
    // slot; A has since left that group, so dockview handed C the whole of A's
    // half of the screen. Note the husk is VISIBLE by now — dockview un-hides
    // the reference group on the way in — which is exactly why the fallback has
    // to be told to exclude it.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left' }, { id: 'g-right' });
    grid.addPanel('session-c', 'g-left');
    grid.addPanel('session-b', 'g-right');

    noteCardCameHome('c');
    settleDockedBackCards(grid.api);
    await flush();

    expect(grid.groupOf('session-c')).toBe('g-right');
  });

  it('sends a card whose own home still exists back to it', async () => {
    // Not the window's reference, the CARD's record — the same question ⤡ asks,
    // asked one step later because dockview got there first.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left' }, { id: 'g-right' }, { id: 'g-mine', hidden: true });
    grid.addPanel('session-c', 'g-left');
    grid.addPanel('session-b', 'g-right');
    sessionStore.setPresentation('c', { home: { groupId: 'g-mine', index: 0, location: 'grid' } });

    noteCardCameHome('c');
    settleDockedBackCards(grid.api);
    await flush();

    expect(grid.groupOf('session-c')).toBe('g-mine');
    // ...and the husk it landed in is on screen again, or the card would be in
    // the DOM, in the right window, and ~1px wide (#434)
    expect(grid.api.groups.find((g) => g.id === 'g-mine')?.api.isVisible).toBe(true);
  });

  it('judges the card by the home it had when it CAME home, not the one it has now', async () => {
    // MEASURED, and the difference between this fix working and doing nothing:
    // dockview's own return fires a layout change, `captureSlots` runs on it,
    // sees the card sitting in a perfectly real grid group and banks THAT group
    // as its home — so by the time the settle asks "is this slot yours?" the
    // answer has become yes for the one card the question exists for. The note
    // carries the record taken as the card crossed back.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left' }, { id: 'g-right' });
    grid.addPanel('session-c', 'g-left');
    grid.addPanel('session-b', 'g-right');

    noteCardCameHome('c'); // C had no home: it was born in the popout
    // ...and now the layout change lands, granting it the slot it never earned
    sessionStore.setPresentation('c', { home: { groupId: 'g-left', index: 0, location: 'grid' } });
    settleDockedBackCards(grid.api);
    await flush();

    expect(grid.groupOf('session-c')).toBe('g-right');
  });

  it('never reads the move as a user drag', async () => {
    // E12-04 adopts the destination's membership from a group change, and the
    // destination here is frequently EMPTY — `pickAdoptedGroupId` would return
    // null and erase the session's persistent group outright. That is #656's
    // headline for the lone branch and it must not come back through this door.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left' }, { id: 'g-right' });
    grid.addPanel('session-c', 'g-left');
    grid.addPanel('session-b', 'g-right');
    const c = grid.api.getPanel('session-c')!;
    let movingDuringMove = false;
    const moveTo = c.api.moveTo.bind(c.api);
    c.api.moveTo = (opts) => {
      movingDuringMove = sessionStore.isMoving('c');
      moveTo(opts);
    };

    noteCardCameHome('c');
    settleDockedBackCards(grid.api);
    await flush();

    expect(movingDuringMove).toBe(true);
    expect(sessionStore.isMoving('c')).toBe(false);
  });

  it('DROPS a note nothing came to read, rather than saving it for later', async () => {
    // The note is only ever read by the `onDidRemovePopoutGroup` dockview fires
    // later in the SAME synchronous operation. Every other popout->grid move
    // leaves one nothing will drain — a tab dragged out of a window that
    // survives, and the drag that empties one (where the removal fires while
    // the panel is still in limbo, i.e. before the note exists). Kept, one of
    // those would be drained by an unrelated window closing minutes later and
    // would teleport a card the user had deliberately placed, on a record taken
    // before they placed it.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left' }, { id: 'g-right' });
    grid.addPanel('session-c', 'g-left');
    grid.addPanel('session-b', 'g-right');

    noteCardCameHome('c');
    await flush(); // the task the note lives in ends here
    settleDockedBackCards(grid.api); // ...and some LATER window closes
    await flush();

    expect(grid.groupOf('session-c')).toBe('g-left');
  });

  it('does nothing during a quit or a layout restore', async () => {
    // The layout being written on the way out is the one WITH the popout in it,
    // and §5.25 promises that window comes back. A restore is the same layout
    // being rebuilt.
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left' }, { id: 'g-right' });
    grid.addPanel('session-c', 'g-left');
    grid.addPanel('session-b', 'g-right');

    sessionStore.setTearingDown(true);
    noteCardCameHome('c');
    settleDockedBackCards(grid.api);
    await flush();
    sessionStore.setTearingDown(false);

    expect(grid.groupOf('session-c')).toBe('g-left');
  });

  it('is a no-op when nothing came home, and survives a card that has gone', async () => {
    const grid = fakeGrid();
    grid.addGroups({ id: 'g-left' });
    grid.addPanel('session-b', 'g-left');

    settleDockedBackCards(grid.api); // nothing noted at all
    noteCardCameHome('ghost'); // ...and one whose panel is not there
    settleDockedBackCards(grid.api);
    await flush();

    expect(grid.ids()).toEqual(['session-b']);
  });

  it('tells our own moves from dockview handing a card back', () => {
    // The note must not be taken for a move that has already placed the card:
    // hiding removes the panel outright, and the ⤡-with-company branch does its
    // own `moveTo`. The lone ⤡ is the exception that needs saying — it arms
    // `isMoving` too and IS one of dockview's returns.
    // `finally`: both flags are module-singleton sets, so an assertion that
    // throws mid-test would leave card `a` flagged for the rest of the file and
    // fail something unrelated three tests later
    try {
      sessionStore.setHiding('a', true);
      expect(isDockviewReturn('a')).toBe(false);
      sessionStore.setHiding('a', false);

      sessionStore.setMoving('a', true);
      expect(isDockviewReturn('a')).toBe(false);
      sessionStore.setMoving('a', false);

      expect(isDockviewReturn('a')).toBe(true);

      const grid = fakeGrid();
      const win = { closed: false, close: () => {} } as unknown as Window;
      grid.addGroups({ id: 'g-left' }, { id: 'pop', type: 'popout', win });
      grid.addPanel('session-a', 'pop');
      popOutCardPanel(grid.api, 'a'); // the lone dock-back: armed AND a return
      expect(sessionStore.isMoving('a')).toBe(true);
      expect(isDockviewReturn('a')).toBe(true);
      forgetDockBacks();
      expect(sessionStore.isMoving('a')).toBe(false);
    } finally {
      sessionStore.setHiding('a', false);
      forgetDockBacks();
      sessionStore.setMoving('a', false);
    }
  });

  it('releases the lone dock-back’s flag on its own if the window never returns', () => {
    // The arm has no `finally`: `w.close()` does not tear the window down
    // synchronously, so the settle is the ordinary release and this is the
    // release for a window that simply never comes back. A card left `isMoving`
    // for ever would silently stop adopting a group on a real drag AND stop
    // suspending when its window is closed — worse than the bug being fixed.
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      const grid = fakeGrid();
      const win = { closed: false, close: () => {} } as unknown as Window;
      grid.addGroups({ id: 'g-left' }, { id: 'pop', type: 'popout', win });
      grid.addPanel('session-a', 'pop');

      popOutCardPanel(grid.api, 'a');
      expect(sessionStore.isMoving('a')).toBe(true);

      vi.advanceTimersByTime(60_000); // nothing ever came home
      expect(sessionStore.isMoving('a')).toBe(false);
    } finally {
      vi.useRealTimers();
      warned.mockRestore();
    }
  });

  it('releases the lone dock-back’s flag even when it has nothing to move', async () => {
    // `popOutCardPanel`'s lone branch arms `setMoving` BEFORE `w.close()`,
    // because the window does not tear down synchronously and there is no
    // `finally` to release it in. The settle is that release — and it has to
    // happen on the path that decides to move nothing as well.
    const grid = fakeGrid();
    const win = { closed: false, close: () => {} } as unknown as Window;
    grid.addGroups({ id: 'g-left' }, { id: 'pop', type: 'popout', win });
    grid.addPanel('session-a', 'pop');
    sessionStore.setPresentation('a', { home: { groupId: 'g-left', index: 0, location: 'grid' } });

    popOutCardPanel(grid.api, 'a'); // alone in its window: the close path
    expect(sessionStore.isMoving('a')).toBe(true);

    // dockview's own return, which the fake window cannot do for us
    grid.api.getPanel('session-a')!.api.moveTo({
      group: grid.api.groups.find((g) => g.id === 'g-left')!,
    });
    noteCardCameHome('a');
    settleDockedBackCards(grid.api);
    await flush();

    expect(grid.groupOf('session-a')).toBe('g-left');
    expect(sessionStore.isMoving('a')).toBe(false);
  });
});

// ── THE LADDER'S OWN HUSK BLINDNESS (#502) ──────────────────────────────────
//
// `moveHome` puts a card stepping back up to `expanded` at its remembered slot.
// It looked that slot up by location alone, which is blind to three things
// #501 taught the `+ session` and reveal doors: a group that has become the
// hidden dock-back husk, one that has become the document area, and one that is
// now in another OS window. The e2e measures the geometry (`toBeVisible()`
// passes at 1.33px); these pin the decision.
describe('expanding a tabbed card — where it goes (#502)', () => {
  afterEach(() => {
    for (const id of ['a', 'b']) sessionStore.forgetPresentation(id);
    delete (window as unknown as { switchboard?: unknown }).switchboard;
  });

  /** a tabbed card sharing the stack with another tabbed card */
  function stacked(slotGroupId: string): ReturnType<typeof fakeGrid> {
    const grid = fakeGrid();
    grid.addGroups(
      { id: 'stack' },
      { id: slotGroupId, hidden: slotGroupId === 'g-husk' },
      { id: 'g-other' }
    );
    grid.addPanel('session-a', 'stack');
    grid.addPanel('session-b', 'stack');
    sessionStore.setPresentation('a', {
      ladder: 'tabbed',
      slot: { groupId: slotGroupId, index: 0, location: 'grid' },
    });
    sessionStore.setPresentation('b', { ladder: 'tabbed' });
    return grid;
  }

  it('revives the husk its slot has become, rather than landing 1px wide in it', async () => {
    const grid = stacked('g-husk');

    await revealCardPanel(grid.api, 'a', false);

    expect(grid.groupOf('session-a')).toBe('g-husk');
    expect(grid.api.groups.find((g) => g.id === 'g-husk')?.api.isVisible).toBe(true);
    expect(sessionStore.getPresentation('a').ladder).toBe('expanded');
  });

  it('refuses a slot that has become the document area, and takes a fresh group', async () => {
    // #462/#501's mirror rule: a session must not displace what you are
    // reading, even when the group used to be its own.
    const grid = stacked('g-doc');
    grid.addPanel('doc-1', 'g-doc');

    await revealCardPanel(grid.api, 'a', false);

    expect(grid.groupOf('session-a')).not.toBe('g-doc');
    expect(grid.groupOf('session-a')).not.toBe('stack');
  });

  it('refuses a slot that is now in another OS window', async () => {
    // a rung change must never spawn or reach into an OS window — the same
    // argument the fresh-group branch already made for a POPOUT slot record,
    // which this had only ever applied when the group was gone
    const grid = fakeGrid();
    const win = { closed: false, close: () => {} } as unknown as Window;
    grid.addGroups({ id: 'stack' }, { id: 'gone-out', type: 'popout', win });
    grid.addPanel('session-a', 'stack');
    grid.addPanel('session-b', 'stack');
    sessionStore.setPresentation('a', {
      ladder: 'tabbed',
      slot: { groupId: 'gone-out', index: 0, location: 'grid' },
    });
    sessionStore.setPresentation('b', { ladder: 'tabbed' });

    await revealCardPanel(grid.api, 'a', false);

    expect(grid.groupOf('session-a')).not.toBe('gone-out');
    expect(grid.groupOf('session-a')).not.toBe('stack');
  });
});

// ── REVEALING A CARD MAIN HAS NO RECORD OF (#687) ───────────────────────────
//
// THE TRAP #687's OWN FIX OPENED, caught in review. `revealNow` rebuilds a
// panel from main's card list, and a card whose `sessions:create` was refused is
// not in it — so the reveal returned empty-handed. That was unreachable while
// such a card had no rail row: it was not in `layoutCards()`, so no sweep could
// collapse it and no surface could ask for it back.
//
// Giving it a row made it reachable in the most ordinary way there is:
// maximizing ANY OTHER card collapses it (`removePanelKeepingSlot` — panel
// gone), and then the rail row, Ctrl+1..9, the collapsed strip, the palette and
// un-maximize all land here. Without the fallback the user gets a row they can
// see, can click, and cannot open, with the overlay's Try again button locked
// behind it — a worse card than the invisible one the issue started with.
describe('revealing a card whose start was refused (#687)', () => {
  let warned: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    warned.mockRestore();
    sessionStore.clearCardNotStarted('ghost');
    sessionStore.forgetPresentation('ghost');
    delete (window as unknown as { switchboard?: unknown }).switchboard;
  });

  it('rebuilds the panel from the store row when main has no record', async () => {
    const grid = fakeGrid();
    stubBridge([]); // main knows nothing about this card, which is the premise
    sessionStore.markCardNotStarted({ id: 'ghost', title: 'ghost', folder: 'C:/p/ghost' });

    await revealCardPanel(grid.api, 'ghost', false);
    await settle();

    expect(grid.ids()).toContain('session-ghost');
    expect(sessionStore.getPresentation('ghost').ladder).toBe('expanded');
  });

  it('and the pre-fix behaviour, stated: an unknown card builds nothing', async () => {
    // The control. Same call, same empty bridge, ONE difference — nothing told
    // the store the card exists. Then there really is no card, and eating the
    // click is right; what was wrong was doing it for a card that IS on screen.
    const grid = fakeGrid();
    stubBridge([]);

    await revealCardPanel(grid.api, 'ghost', false);
    await settle();

    expect(grid.ids()).not.toContain('session-ghost');
    // ...out loud, since it is the branch that eats a click
    expect(warned).toHaveBeenCalledWith(expect.stringContaining('nothing to reveal for ghost'));
  });

  it('prefers main’s record when there is one', async () => {
    // A card that failed once and started on the retry is marked AND listed
    // (the store's dedupe hides our row). The rebuild must use main's fields,
    // not the stale ones we minted before the start.
    const grid = fakeGrid();
    stubBridge([{ cardId: 'ghost' }]);
    sessionStore.markCardNotStarted({ id: 'ghost', title: 'stale', folder: 'C:/p/stale' });

    await revealCardPanel(grid.api, 'ghost', false);
    await settle();

    expect(grid.ids()).toContain('session-ghost');
    expect(warned).not.toHaveBeenCalled();
  });
});

// ── CLUSTERING A CARD WITH ITS GROUP-MATES (#503) ───────────────────────────
//
