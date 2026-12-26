import { describe, it, expect } from 'vitest';
import {
  cycleMode,
  DEFAULT_LAYOUT,
  forgetLayoutCard,
  isEnforced,
  isMaximizeStanding,
  LayoutCard,
  LayoutState,
  loadLayout,
  persistableLayout,
  plan,
  pruneLayout,
  restorableRungs,
  snapshotRungs,
  withMaximized,
  withMode,
  withoutMaximized,
} from './layout-mode';
import type { Ladder } from './presentation';

/** a card at the default rung, needing nothing, in the main window */
function card(cardId: string, over: Partial<LayoutCard> = {}): LayoutCard {
  return { cardId, ladder: 'expanded', needsAttention: false, poppedOut: false, ...over };
}

const state = (over: Partial<LayoutState> = {}): LayoutState => ({
  ...DEFAULT_LAYOUT,
  ...over,
});

/** the plan as a plain map, for readable assertions */
function moves(
  s: LayoutState,
  cards: LayoutCard[],
  activeCardId: string | null = null,
  trigger: 'switch' | 'react' = 'switch',
  restore?: Record<string, Ladder>
): Record<string, Ladder> {
  const out: Record<string, Ladder> = {};
  for (const m of plan({ state: s, cards, activeCardId, trigger, ...(restore ? { restore } : {}) })) {
    out[m.cardId] = m.rung;
  }
  return out;
}

describe('layout modes (E9-07, §5.8)', () => {
  describe('grid', () => {
    it('gives every session a card again — including hidden ones', () => {
      const cards = [
        card('a', { ladder: 'collapsed' }),
        card('b', { ladder: 'hidden' }),
        card('c', { ladder: 'tabbed' }),
        card('d'),
      ];
      expect(moves(state({ mode: 'grid' }), cards, 'd')).toEqual({
        a: 'expanded',
        b: 'expanded',
        c: 'expanded',
        // 'd' is already expanded: a card that is where the mode wants it must
        // produce no dockview work at all
      });
    });

    it('is NOT enforced between switches — the default mode must never undo the ladder', () => {
      // The rule this file exists to protect: grid says "every session gets a
      // card", so a standing grid sweep would re-expand every card the user
      // collapsed by hand on the next status change.
      const cards = [card('a', { ladder: 'collapsed' }), card('b')];
      expect(isEnforced(state({ mode: 'grid' }))).toBe(false);
      expect(moves(state({ mode: 'grid' }), cards, 'b', 'react')).toEqual({});
      // ...and it still rearranges when you actually switch into it
      expect(moves(state({ mode: 'grid' }), cards, 'b', 'switch')).toEqual({ a: 'expanded' });
    });
  });

  describe('focus', () => {
    it('keeps the card you are IN and folds the rest into the strip', () => {
      const cards = [card('a'), card('b'), card('c')];
      expect(moves(state({ mode: 'focus' }), cards, 'b')).toEqual({
        a: 'collapsed',
        c: 'collapsed',
      });
    });

    it('follows focus: the big card moves with you', () => {
      const cards = [card('a', { ladder: 'collapsed' }), card('b'), card('c', { ladder: 'collapsed' })];
      // clicking 'c' expands it (the reveal contract) and this then folds 'b'
      expect(moves(state({ mode: 'focus' }), cards, 'c', 'react')).toEqual({
        c: 'expanded',
        b: 'collapsed',
      });
    });

    it('expands before it collapses — a card comes home to a slot that still exists', () => {
      const cards = [card('a'), card('b', { ladder: 'hidden' })];
      const list = plan({
        state: state({ mode: 'focus' }),
        cards,
        activeCardId: 'b',
        trigger: 'switch',
      });
      expect(list.map((m) => m.cardId)).toEqual(['b', 'a']);
    });

    it('falls back to the first card in rail order when nothing is focused', () => {
      // a relaunch lands here: the mode is restored before anything is focused,
      // and folding the ENTIRE workspace away would not be "one large + strips"
      const cards = [card('a'), card('b'), card('c')];
      expect(moves(state({ mode: 'focus' }), cards, null)).toEqual({
        b: 'collapsed',
        c: 'collapsed',
      });
    });

    it('keeps the card that is ALREADY big when focus moves off the cards', () => {
      // `activeCard` goes null whenever the active panel is not a session card —
      // opening a Changes tab does it. The big card must not jump to rail
      // position 1 because you looked at a diff.
      const cards = [card('a', { ladder: 'collapsed' }), card('b'), card('c', { ladder: 'collapsed' })];
      expect(moves(state({ mode: 'focus' }), cards, null, 'react')).toEqual({});
    });

    it('does not pick a big card for you when TWO are expanded', () => {
      // The case "first expanded card" gets wrong, and it is the normal one:
      // E9-05 reveals a session that needs a human WITHOUT focusing it, so a
      // second expanded card is routine. Open the Changes tab on the card you
      // are reading (activeCard -> null) and guessing would hand the screen to
      // the blocked session and fold the one you were reading.
      const cards = [
        card('a', { needsAttention: true }), // revealed by E9-05, not focused
        card('b'), // the one the user is actually reading
        card('c', { ladder: 'collapsed' }),
      ];
      expect(moves(state({ mode: 'focus' }), cards, null, 'react')).toEqual({});
    });

    it('does not go and fetch a card nobody put on screen', () => {
      // Folding cards away by hand can leave nothing expanded and nothing
      // focused. A reactive pass must not answer that by re-expanding rail position 1 —
      // that would be one §5.8 feature quietly undoing another.
      const cards = [card('a', { ladder: 'collapsed' }), card('b', { ladder: 'collapsed' })];
      expect(moves(state({ mode: 'focus' }), cards, null, 'react')).toEqual({});
      // ...but asking for focus mode outright still gives you a card
      expect(moves(state({ mode: 'focus' }), cards, null, 'switch')).toEqual({ a: 'expanded' });
    });

    it('a POPPED-OUT card is never the big card — it is in another window', () => {
      // folding this window around a card that is not in it empties the screen
      const cards = [card('a', { poppedOut: true }), card('b'), card('c')];
      expect(moves(state({ mode: 'focus' }), cards, 'a')).toEqual({ c: 'collapsed' });
    });

    it('an unknown active card is not the big card — the rail order is', () => {
      const cards = [card('a'), card('b')];
      expect(moves(state({ mode: 'focus' }), cards, 'ghost')).toEqual({ b: 'collapsed' });
    });
  });

  describe('queue', () => {
    it('expands only the sessions that need a human', () => {
      const cards = [
        card('a', { ladder: 'collapsed', needsAttention: true }),
        card('b'),
        card('c', { needsAttention: true }),
      ];
      expect(moves(state({ mode: 'queue' }), cards, null)).toEqual({
        a: 'expanded',
        // c already is
        b: 'collapsed',
      });
    });

    it('expands a session THE INSTANT it needs attention (the done-when)', () => {
      const before = [card('a'), card('b', { ladder: 'collapsed' })];
      expect(moves(state({ mode: 'queue' }), before, 'a', 'react')).toEqual({});
      const after = [card('a'), card('b', { ladder: 'collapsed', needsAttention: true })];
      expect(moves(state({ mode: 'queue' }), after, 'a', 'react')).toEqual({ b: 'expanded' });
    });

    it('does not empty the workspace out from under you: the focused card stays', () => {
      const cards = [card('a'), card('b'), card('c')];
      expect(moves(state({ mode: 'queue' }), cards, 'a')).toEqual({
        b: 'collapsed',
        c: 'collapsed',
      });
    });
  });

  describe('the exemptions', () => {
    it('never folds a session that needs a human — in ANY mode', () => {
      // E9-05 would reveal it again on the next event and the next sweep would
      // fold it again: a mode and the attention system taking turns on one card
      const cards = [card('a'), card('b', { needsAttention: true })];
      expect(moves(state({ mode: 'focus' }), cards, 'a')).toEqual({});
      expect(moves(state({ maximized: 'a' }), cards, 'a')).toEqual({});
    });

    it('never touches a popped-out card — that would close an OS window', () => {
      const cards = [card('a'), card('b', { poppedOut: true })];
      expect(moves(state({ mode: 'focus' }), cards, 'a')).toEqual({});
      expect(moves(state({ mode: 'queue' }), cards, 'a')).toEqual({});
    });

    it('leaves a card that is already out of the way where the user put it', () => {
      const cards = [card('a'), card('b', { ladder: 'hidden' }), card('c', { ladder: 'tabbed' })];
      // 'hidden' and 'tabbed' both satisfy "out of the way"; promoting them to
      // `collapsed` would be a demotion the user has to undo
      expect(moves(state({ mode: 'focus' }), cards, 'a')).toEqual({});
    });
  });

  describe('maximize', () => {
    it('blows one card up and puts the rest away, whatever the mode says', () => {
      const cards = [card('a'), card('b'), card('c', { ladder: 'collapsed' })];
      expect(moves(state({ maximized: 'b', mode: 'grid' }), cards, 'b')).toEqual({
        a: 'collapsed',
        // 'c' is already out of the way, 'b' is already expanded
      });
    });

    it('puts away the card you were in — unlike every other sweep', () => {
      const cards = [card('a'), card('b')];
      // focus mode spares the active card; a maximize on ANOTHER card is an
      // explicit "put the rest away", and the active card is part of the rest
      expect(moves(state({ mode: 'focus' }), cards, 'a')).toEqual({ b: 'collapsed' });
      expect(moves(state({ maximized: 'b' }), cards, 'a')).toEqual({ a: 'collapsed' });
    });

    it('restores the PRIOR layout, not the current mode', () => {
      // §5.8, verbatim: "restores the prior layout on repeat". A card the user
      // had hidden before maximizing is hidden again afterwards.
      const before = [card('a'), card('b', { ladder: 'hidden' }), card('c', { ladder: 'tabbed' })];
      const snapshot = snapshotRungs(before);
      expect(snapshot).toEqual({ a: 'expanded', b: 'hidden', c: 'tabbed' });

      const held = withMaximized(state({ mode: 'grid' }), 'a', snapshot);
      expect(held.maximized).toBe('a');

      // ...the workspace is now all-collapsed around 'a'
      const after = [card('a'), card('b', { ladder: 'collapsed' }), card('c', { ladder: 'collapsed' })];
      const restore = held.restore;
      expect(withoutMaximized(held)).toEqual(DEFAULT_LAYOUT);
      expect(moves(state(), after, 'a', 'switch', restore)).toEqual({
        b: 'hidden',
        c: 'tabbed',
      });
    });

    it('a restore beats the exemptions — the user is being put back, not overridden', () => {
      const cards = [card('a', { ladder: 'collapsed', needsAttention: true, poppedOut: false })];
      expect(moves(state(), cards, 'a', 'switch', { a: 'expanded' })).toEqual({ a: 'expanded' });
    });

    it('a second maximize keeps the FIRST snapshot', () => {
      // the arrangement worth restoring is the one before the first blow-up,
      // not the all-collapsed workspace the first one produced
      const original = { a: 'expanded', b: 'hidden' } as Record<string, Ladder>;
      const held = withMaximized(DEFAULT_LAYOUT, 'a', original);
      const again = withMaximized(held, 'b', { a: 'collapsed', b: 'expanded' });
      expect(again.maximized).toBe('b');
      expect(again.restore).toEqual(original);
    });

    // ── #818: a maximize left on for days must not replay a stale arrangement ──
    //
    // Since #813 a held maximize stops rearranging anything after the moment it
    // is taken, so it can sit for DAYS with the workspace looking completely
    // normal — the only sign is the chip's `· maximized`. Undoing it then put
    // back an arrangement nobody remembered asking for. Two narrowings, both
    // MONOTONE (they can only make the undo do less, never more).

    describe('is this maximize still standing? (#818)', () => {
      it('stands while its card is still the one filling the workspace', () => {
        const cards = [card('a'), card('b', { ladder: 'collapsed' })];
        expect(isMaximizeStanding(state({ maximized: 'a' }), cards)).toBe(true);
      });

      it('does NOT stand once the user has put that card away', () => {
        // the Monday/Thursday case: the maximize is still recorded, but the
        // workspace stopped looking like it long ago
        for (const rung of ['collapsed', 'tabbed', 'hidden'] as const) {
          const cards = [card('a', { ladder: rung }), card('b')];
          expect(isMaximizeStanding(state({ maximized: 'a' }), cards)).toBe(false);
        }
      });

      it('does not stand for a card that is gone, and holds nothing for no maximize', () => {
        expect(isMaximizeStanding(state({ maximized: 'ghost' }), [card('a')])).toBe(false);
        expect(isMaximizeStanding(state(), [card('a')])).toBe(false);
      });

      it('stands when the maximized card is popped out at a NON-expanded rung', () => {
        // a popped-out card that was `tabbed` keeps `tabbed`. Reading that as
        // not-standing would send the gesture to a fresh maximize, whose
        // up-push runs BEFORE the popped-out exemption and would drag the panel
        // out of the window the user placed.
        const cards = [card('a', { poppedOut: true, ladder: 'tabbed' }), card('b')];
        expect(isMaximizeStanding(state({ maximized: 'a' }), cards)).toBe(true);
      });

      it('still stands when the maximized card is POPPED OUT', () => {
        // it is expanded — in its own window. Reading this as "not standing"
        // would take a fresh maximize and fold the main window around a card
        // that is not in it.
        const cards = [card('a', { poppedOut: true }), card('b', { ladder: 'collapsed' })];
        expect(isMaximizeStanding(state({ maximized: 'a' }), cards)).toBe(true);
      });
    });

    describe('which of the snapshot survives (#818)', () => {
      it('keeps the WHOLE snapshot when nothing has moved — the ordinary undo is unchanged', () => {
        // The guard on "take a maximize, undo it a minute later". If this ever
        // goes red, the fix has started costing the common case.
        const snapshot = { a: 'expanded', b: 'expanded', c: 'hidden' } as Record<string, Ladder>;
        const held = withMaximized(DEFAULT_LAYOUT, 'a', snapshot);
        const now = [card('a'), card('b', { ladder: 'collapsed' }), card('c', { ladder: 'hidden' })];
        expect(restorableRungs(held, now)).toEqual(snapshot);
      });

      it('drops a card the user has RE-EXPANDED since — the actual bug', () => {
        // snapshot says hidden; the user has since brought it back. Replaying
        // `hidden` would hide a session they deliberately re-opened.
        const held = withMaximized(DEFAULT_LAYOUT, 'a', { a: 'expanded', b: 'hidden' });
        const now = [card('a'), card('b', { ladder: 'expanded' })];
        expect(restorableRungs(held, now)).toEqual({ a: 'expanded' });
      });

      it('drops a card the user has pushed FURTHER DOWN since', () => {
        const held = withMaximized(DEFAULT_LAYOUT, 'a', { a: 'expanded', b: 'expanded' });
        const now = [card('a'), card('b', { ladder: 'hidden' })];
        expect(restorableRungs(held, now)).toEqual({ a: 'expanded' });
      });

      it('keeps a card still folded exactly as this maximize left it', () => {
        // snapshot `expanded`, now `collapsed` — that IS what the maximize did,
        // so the undo still un-folds it. Without this the undo would do nothing.
        const held = withMaximized(DEFAULT_LAYOUT, 'a', { a: 'expanded', b: 'expanded' });
        const now = [card('a'), card('b', { ladder: 'collapsed' })];
        expect(restorableRungs(held, now)).toEqual({ a: 'expanded', b: 'expanded' });
      });

      it('keeps a card the maximize was never allowed to fold', () => {
        // it needed a human, so the exemption spared it and it is still
        // expanded — the accepted set for an `expanded` snapshot is both rungs,
        // which is also what keeps "a maximize is not a trap" working.
        const held = withMaximized(DEFAULT_LAYOUT, 'a', { a: 'expanded', b: 'expanded' });
        const now = [card('a'), card('b', { needsAttention: true })];
        expect(restorableRungs(held, now)).toEqual({ a: 'expanded', b: 'expanded' });
      });

      it('judges the MAXIMIZED card against `expanded` specifically', () => {
        // it was collapsed before the maximize and is expanded now: that is
        // exactly what the maximize produced, so the undo re-collapses it
        const held = withMaximized(DEFAULT_LAYOUT, 'a', { a: 'collapsed' });
        expect(restorableRungs(held, [card('a')])).toEqual({ a: 'collapsed' });
        // ...but a maximized card the user has since hidden keeps nothing
        expect(restorableRungs(held, [card('a', { ladder: 'hidden' })])).toEqual({});
      });

      it('holds nothing for closed cards, or when no maximize is held', () => {
        const held = withMaximized(DEFAULT_LAYOUT, 'a', { a: 'expanded', gone: 'hidden' });
        expect(restorableRungs(held, [card('a')])).toEqual({ a: 'expanded' });
        expect(restorableRungs(DEFAULT_LAYOUT, [card('a')])).toEqual({});
      });
    });

    describe('a restore is the WHOLE plan (#818)', () => {
      it('leaves a card created since the snapshot alone, even on a grid switch', () => {
        // grid's own plan wants every card expanded. Falling through to it would
        // move a card the restore deliberately says nothing about.
        const cards = [card('a'), card('newbie', { ladder: 'collapsed' })];
        expect(moves(state({ mode: 'grid' }), cards, 'a', 'switch', { a: 'expanded' })).toEqual({});
      });

      it('an emptied restore moves NOTHING — it cannot re-expand the workspace', () => {
        // the end state of a fully-stale snapshot: every entry filtered out. It
        // must be a no-op, not a grid sweep.
        const cards = [card('a', { ladder: 'collapsed' }), card('b', { ladder: 'hidden' })];
        expect(moves(state({ mode: 'grid' }), cards, null, 'switch', {})).toEqual({});
      });
    });

    it('a maximize whose card is gone stops holding the workspace open', () => {
      const held = withMaximized(DEFAULT_LAYOUT, 'a', { a: 'expanded', b: 'collapsed' });
      expect(pruneLayout(held, ['b'])).toEqual(DEFAULT_LAYOUT);
      // a live maximize with a dead snapshot entry keeps the maximize
      expect(pruneLayout(held, ['a'])).toEqual(
        expect.objectContaining({ maximized: 'a', restore: { a: 'expanded' } })
      );
      // nothing stale: no write, no re-render
      expect(pruneLayout(held, ['a', 'b'])).toBeNull();
      expect(pruneLayout(DEFAULT_LAYOUT, [])).toBeNull();
    });

    it('is dropped the moment its card is closed, not at the next boot', () => {
      const held = withMaximized(DEFAULT_LAYOUT, 'a', { a: 'expanded', b: 'collapsed' });
      expect(forgetLayoutCard(held, 'a')).toEqual(DEFAULT_LAYOUT);
      expect(forgetLayoutCard(held, 'b')).toEqual(
        expect.objectContaining({ maximized: 'a', restore: { a: 'expanded' } })
      );
      expect(forgetLayoutCard(held, 'nobody')).toBeNull();
    });

    it('is dropped by a mode switch — you asked for a whole arrangement', () => {
      const held = withMaximized(DEFAULT_LAYOUT, 'a', { a: 'expanded' });
      expect(withMode('queue')).toEqual({ mode: 'queue', maximized: null, restore: {} });
      expect(withMode('queue').maximized).toBeNull();
      expect(held.maximized).toBe('a'); // ...and the edit is immutable
    });

    it('a maximize whose card is not in the rail is ignored, not obeyed', () => {
      // fail-open: a maximize left over from a card that has been CLOSED folds
      // nothing. The switch sees grid's own plan and nothing else — so only the
      // hand-collapsed 'a' comes back, because this IS a grid switch.
      const cards = [card('a', { ladder: 'collapsed' }), card('b')];
      expect(moves(state({ maximized: 'ghost', mode: 'grid' }), cards, 'b', 'switch')).toEqual({
        a: 'expanded',
      });
      // ...and a LIVE maximize, for contrast, folds 'b' on the very same switch
      expect(moves(state({ maximized: 'a', mode: 'grid' }), cards, 'b', 'switch')).toEqual({
        a: 'expanded',
        b: 'collapsed',
      });
    });

    it('lets you go and look at another session while it is held', () => {
      // Clicking a session reveals it (§5.8). If the next reactive sweep folded
      // it straight back, a maximize would be a trap with one way out that
      // nothing on screen mentions.
      const cards = [card('a'), card('b')];
      expect(moves(state({ maximized: 'a' }), cards, 'b', 'react')).toEqual({});
      // ...but taking the maximize in the first place still puts 'b' away
      expect(moves(state({ maximized: 'a' }), cards, 'b', 'switch')).toEqual({ b: 'collapsed' });
    });

    it('does not fold the session you LEFT while it is held (#813)', () => {
      // The owner's repro: 'a' maximized, went to look at 'b', then clicked 'c'
      // (a rail row or a card — both just move the active card). 'b' is WORKING,
      // so it needs nobody, and it used to fold the moment it stopped being the
      // active one. The test above only ever asserted the card you went TO.
      const cards = [card('a'), card('b'), card('c')];
      expect(moves(state({ maximized: 'a' }), cards, 'c', 'react')).toEqual({});
      // the witness that this is the MAXIMIZE's rule and not an accident of the
      // cards: focus mode is a mode the user picked, and the same walk does fold
      expect(moves(state({ mode: 'focus' }), cards, 'c', 'react')).toEqual({
        a: 'collapsed',
        b: 'collapsed',
      });
    });

    it('under Focus and Queue, a held maximize leaves the MODE in charge of a reactive pass (#813)', () => {
      // Focus: the big card follows you — off the maximized one, too
      expect(moves(state({ mode: 'focus', maximized: 'a' }), [card('a'), card('b')], 'b', 'react')).toEqual({
        a: 'collapsed',
      });
      // Queue: a session that starts needing you still comes out the instant it
      // does — a held maximize must not quietly switch that off
      expect(
        moves(
          state({ mode: 'queue', maximized: 'a' }),
          [card('a'), card('b', { ladder: 'collapsed', needsAttention: true })],
          'a',
          'react'
        )
      ).toEqual({ b: 'expanded' });
    });

    it('does not re-expand a maximized card the user collapsed by hand (#813)', () => {
      // a status push is not the user asking for the blow-up again
      const cards = [card('a', { ladder: 'collapsed' }), card('b')];
      expect(moves(state({ maximized: 'a' }), cards, 'b', 'react')).toEqual({});
      // ...while taking the maximize still expands it
      expect(moves(state({ maximized: 'a' }), cards, 'b', 'switch')).toEqual({
        a: 'expanded',
        b: 'collapsed',
      });
    });

    it('never closes an OS window to restore a card popped out since', () => {
      const cards = [card('a', { poppedOut: true })];
      expect(moves(state(), cards, null, 'switch', { a: 'collapsed' })).toEqual({});
      // it may still come HOME, which opens nothing and closes nothing
      expect(
        moves(state(), [card('a', { ladder: 'collapsed' })], null, 'switch', { a: 'expanded' })
      ).toEqual({ a: 'expanded' });
    });
  });

  describe('the setting itself', () => {
    it('cycles grid → focus → queue → grid', () => {
      expect(cycleMode('grid')).toBe('focus');
      expect(cycleMode('focus')).toBe('queue');
      expect(cycleMode('queue')).toBe('grid');
    });

    it('is enforced by every mode but the default — and NOT by a maximize (#813)', () => {
      expect(isEnforced(DEFAULT_LAYOUT)).toBe(false);
      expect(isEnforced(state({ mode: 'focus' }))).toBe(true);
      expect(isEnforced(state({ mode: 'queue' }))).toBe(true);
      // a maximize is a gesture: it rearranged once, when it was taken
      expect(isEnforced(state({ maximized: 'a' }))).toBe(false);
      // ...and holding one does not switch off the mode underneath it
      expect(isEnforced(state({ mode: 'focus', maximized: 'a' }))).toBe(true);
    });

    it('an untouched workspace writes NOTHING to the ui blob', () => {
      expect(persistableLayout(DEFAULT_LAYOUT)).toBeNull();
      expect(persistableLayout(withMode('grid'))).toBeNull();
    });

    it('round-trips through the blob — the mode survives a relaunch (§5.25)', () => {
      const held = withMaximized(withMode('queue'), 'a', { a: 'expanded', b: 'hidden' });
      const blob = persistableLayout(held);
      expect(blob).toEqual({ mode: 'queue', maximized: 'a', restore: { a: 'expanded', b: 'hidden' } });
      expect(loadLayout(blob)).toEqual(held);
    });

    it('a snapshot with no maximize is dropped on the way out AND on the way in', () => {
      // the snapshot belongs to the maximize; on its own it is a stale record
      // that a later restore would apply out of nowhere
      expect(persistableLayout(state({ mode: 'focus', restore: { a: 'hidden' } }))).toEqual({
        mode: 'focus',
      });
      expect(loadLayout({ mode: 'focus', restore: { a: 'hidden' } }).restore).toEqual({});
    });

    it('survives a blob written by a newer (or older) build', () => {
      expect(loadLayout(null)).toEqual(DEFAULT_LAYOUT);
      expect(loadLayout('grid')).toEqual(DEFAULT_LAYOUT);
      expect(loadLayout({ mode: 'mosaic' })).toEqual(DEFAULT_LAYOUT);
      expect(loadLayout({ mode: 'focus', maximized: 42 })).toEqual(
        expect.objectContaining({ mode: 'focus', maximized: null })
      );
      expect(
        loadLayout({ mode: 'grid', maximized: 'a', restore: { a: 'nowhere', b: 'tabbed' } }).restore
      ).toEqual({ b: 'tabbed' });
    });
  });
});

// ── the invariant §5.8's pinning contract leans on (P2-E9-09) ───────────────
//
// Since issue 2253 the grid does not hand a mode the pinned cards at all, so a
// mode leaves them alone. Before that, E9-09 deliberately did NOT exempt them: a
// mode changes a card's RUNG, and §5.8 says pinning protects "existence and
// position, not size". This stays, for every card: a mode can never put
// a card somewhere it stops being LISTED — every demotion lands on `collapsed`,
// which shows a row in the strip, where lib/ladder's fold exemption keeps a
// pinned session a row of its own.
//
// Nothing enforced that. Add a fourth mode that wants `tabbed` or `hidden` and
// a pinned session would silently vanish from the strip with every existing
// test still green. This is that enforcement, asserted over the rungs `plan`
// can actually emit rather than over a list someone has to remember to update.
describe('a layout mode never hides a card outright (the E9-09 load-bearing invariant)', () => {
  it('every rung plan() can emit is one that still shows the session somewhere', () => {
    const cards = [
      card('a'),
      card('b', { needsAttention: true }),
      card('c', { ladder: 'collapsed' }),
      card('d', { poppedOut: true }),
      card('e', { ladder: 'hidden' }),
    ];
    const emitted = new Set<Ladder>();
    for (const mode of ['grid', 'focus', 'queue'] as const) {
      for (const trigger of ['switch', 'react'] as const) {
        for (const active of [null, 'a', 'c', 'e']) {
          for (const maximized of [null, 'a', 'b']) {
            const s = state({ mode, maximized, restore: {} });
            for (const m of plan({ state: s, cards, activeCardId: active, trigger })) {
              emitted.add(m.rung);
            }
          }
        }
      }
    }
    // it has to have DONE something, or the loop above proves nothing
    expect(emitted.size).toBeGreaterThan(0);
    for (const rung of emitted) {
      // A layout mode only ever leaves a pinned card `expanded` or
      // `collapsed`. It never stacks one behind a tab or hides it: those are
      // things only the user does to a session they pinned.
      expect(rung === 'expanded' || rung === 'collapsed').toBe(true);
    }
  });

  it('...and a RESTORE may still put a card back on any rung, because the user put it there', () => {
    // the exemption is about what a MODE does unasked; an un-maximize replaying
    // the user's own prior arrangement is not that, and must stay exact
    const back = plan({
      state: state({ maximized: 'a', restore: { b: 'hidden' } }),
      cards: [card('a'), card('b')],
      activeCardId: 'a',
      trigger: 'switch',
      restore: { b: 'hidden' },
    });
    expect(back).toContainEqual({ cardId: 'b', rung: 'hidden' });
  });
});
