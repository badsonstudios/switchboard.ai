// What the three chord families say, and when (#581).
//
// The sentence IS the product of this item: it has no pixels, no layout and no
// button, so "it renders" proves nothing and the words are the only thing a user
// ever receives. Two halves, and both matter for a different reason:
//
//   • THE WORDS, against the real `en.json` through the real ICU chain. A key
//     written `{{title}}` renders its braces verbatim to the user and every
//     mustache-era harness was green while doing it (#207) — `test-i18n.ts` says
//     why there is one way to initialise i18next and this is it.
//   • WHEN. Each family learns its outcome differently — two synchronously, one
//     only when the store says so — and the failure mode of getting that wrong is
//     an announcement that is confidently false, which §5.32's own note calls
//     worse than silence.
import { describe, it, expect, beforeEach } from 'vitest';
import i18next from 'i18next';
import { initI18nForTests } from '../i18n/test-i18n';
import {
  ladderSaid,
  pinSaid,
  reorderSaid,
  sayPinToggled,
  sayReordered,
  sayWaitDismissed,
  setLadderAloud,
  stepLadderAloud,
  type Translate,
} from './session-voice';
import { announce, resetAnnouncementsForTest, subscribeAnnouncements } from './live-region';
import { LADDER_ORDER } from './ladder';
import type { Ladder } from './presentation';
import { sessionStore } from '../store/session-store';
import type { RailGroup, RailSession } from '../model/types';

const t: Translate = (key, vars) => String(i18next.t(key, vars));

/** everything said during one case, in order */
let heard: string[] = [];

/** let the ladder's promise chain settle — it announces in a microtask, because
 *  the truth about a rung is only available once the transition is over */
const flush = (): Promise<void> => new Promise((res) => setTimeout(res, 0));

// `sessionStore` is a module singleton and card ids are uuids in the app, so each
// case mints its own rather than sharing "c1" with the case before it.
let n = 0;
const card = (): string => `card-${n++}`;

const session = (id: string, title = id, over: Partial<RailSession> = {}): RailSession => ({
  id,
  title,
  folder: `C:/Projects/${title}`,
  status: 'idle',
  ...over,
});

beforeEach(async () => {
  await initI18nForTests();
  resetAnnouncementsForTest();
  heard = [];
  subscribeAnnouncements((text) => heard.push(text));
  sessionStore.setSessions([]);
  sessionStore.setGroups([]);
});

describe('a dismissed "waiting" says what its group now reads (#1413)', () => {
  it('names the session and the new roll-up, in the header\'s own words', () => {
    const [a, b, c] = [card(), card(), card()];
    const g: RailGroup = { id: 'g-1413', name: 'Work', color: 'var(--accent-1)' };
    sessionStore.setGroups([g]);
    sessionStore.setSessions([
      session(a, 'alpha', { status: 'done', groupId: g.id }),
      session(b, 'beta', { status: 'done', groupId: g.id }),
      session(c, 'gamma', { status: 'done', groupId: g.id }),
    ]);
    sessionStore.dismissWait(a);
    sayWaitDismissed(a);
    expect(heard).toEqual(['alpha is no longer marked waiting. Work: 2 waiting']);
    sessionStore.dismissWait(b);
    sessionStore.dismissWait(c);
    sayWaitDismissed(c);
    expect(heard[1]).toBe('gamma is no longer marked waiting. Work: calm');
  });

  it('counts the worker sessions under a PM session in the group, as its header does (issue 2144)', () => {
    const [pm, w1, w2] = [card(), card(), card()];
    const g = { id: `g-${pm}`, name: 'Work', color: 'var(--status-working)' };
    sessionStore.setGroups([g]);
    sessionStore.setSessions([
      session(pm, 'lead', { groupId: g.id }),
      session(w1, 'one', { status: 'done' }),
      session(w2, 'two', { status: 'done' }),
    ]);
    sessionStore.setStarters(new Map([[w1, pm], [w2, pm]]));
    sessionStore.setPmCards(new Set([pm]));
    try {
      sessionStore.dismissWait(w1);
      sayWaitDismissed(w1);
      expect(heard).toEqual(['one is no longer marked waiting. Work: 1 waiting']);
    } finally {
      sessionStore.setStarters(new Map());
      sessionStore.setPmCards(new Set());
    }
  });
});

describe('the words, through the real ICU chain', () => {
  it('says the pin STATE, not the gesture', () => {
    expect(pinSaid(t, 'switchboard', true)).toBe('switchboard pinned');
    expect(pinSaid(t, 'switchboard', false)).toBe('switchboard unpinned');
  });

  it('names the position for a move, in the menu path\u2019s own sentence', () => {
    // `rail.reordered` VERBATIM: §5.32's "never a parallel path that can drift"
    // is about the words as much as about the write, and the rail's menu has been
    // speaking this one since #559
    const said = reorderSaid(t, {
      title: 'switchboard',
      group: 'Work',
      position: 2,
      count: 5,
      moved: true,
    });
    expect(said).toBe('switchboard is now 2 of 5 in Work');
    expect(said).toBe(
      t('rail.reordered', { title: 'switchboard', position: 2, count: 5, group: 'Work' })
    );
  });

  it('names the position for a REFUSED move too', () => {
    // the menu dims an unavailable step and a screen reader reads it as
    // unavailable (#559). A chord has no such affordance, so silence at the top
    // of a list is indistinguishable from a dead keybinding.
    expect(
      reorderSaid(t, { title: 'switchboard', group: 'Work', position: 1, count: 5, moved: false })
    ).toBe('switchboard is still 1 of 5 in Work');
  });

  it('gives every rung words a person would use', () => {
    expect(ladderSaid(t, 'switchboard', 'expanded')).toBe('switchboard expanded');
    expect(ladderSaid(t, 'switchboard', 'collapsed')).toBe('switchboard collapsed');
    expect(ladderSaid(t, 'switchboard', 'tabbed')).toBe(
      'switchboard stacked with the tabbed sessions'
    );
  });

  it('names the way back out of the bottom rung (#941)', () => {
    // The keyboard cannot climb back up from `hidden`: a card with no dockview
    // panel is no card's `activeCardId`, so every card-scoped chord is inert
    // against it. Reaching it is therefore a ONE-WAY DOOR for the keyboard, and
    // the announcement is the only affordance that can say so — which is why
    // this rung alone says more than its name.
    const said = ladderSaid(t, 'switchboard', 'hidden');
    expect(said).toBe(
      'switchboard hidden, still running — use Go to switchboard in the command list to bring it back'
    );
    // and the route it names is the one the palette really offers, spelled the
    // way the palette spells it (a rename of that title has to be followed here)
    expect(said).toContain(t('commands.goToSession', { title: 'switchboard' }));
  });

  it('has words for EVERY rung the ladder defines, not just the four listed above', () => {
    // driven off `LADDER_ORDER` rather than a hand-written list, because
    // `ladder.rung.${rung}` is a dynamic key: a fifth rung would ship a missing
    // one, and i18next renders a missing key as the key itself — a screen reader
    // reading out "ladder.rung.floating" to the user
    expect(LADDER_ORDER.length).toBeGreaterThan(0);
    for (const rung of LADDER_ORDER) {
      // the rung's own word, asked for directly. `ladderSaid` has taken a
      // special path for `hidden` since #941, so a loop over its OUTPUT alone
      // would stop proving that `ladder.rung.hidden` exists at all — and it
      // still has to, because the refused sentence ("is already hidden") uses it.
      const word = t(`ladder.rung.${rung}`);
      expect(word, `no words for the '${rung}' rung`).not.toContain('ladder.rung');
      expect(word).not.toBe('');
      const said = ladderSaid(t, 'switchboard', rung);
      expect(said, `no words for the '${rung}' rung`).not.toContain('ladder.rung');
      expect(said).toContain('switchboard');
      expect(said).not.toBe('switchboard '); // a key that resolved to nothing
      expect(ladderSaid(t, 'switchboard', rung, false)).toContain(word);
    }
  });

  it('says "already" when the step had nowhere to go', () => {
    expect(ladderSaid(t, 'switchboard', 'hidden', false)).toBe('switchboard is already hidden');
  });

  it('leaves no placeholder unexpanded in any of them', () => {
    // the #207 defect, caught at the one layer that sees the real catalog AND the
    // real interpolator: a brace reaching this assertion reached the user
    const all = [
      pinSaid(t, 'x', true),
      pinSaid(t, 'x', false),
      reorderSaid(t, { title: 'x', group: 'g', position: 1, count: 2, moved: true }),
      reorderSaid(t, { title: 'x', group: 'g', position: 1, count: 2, moved: false }),
      ladderSaid(t, 'x', 'expanded'),
      ladderSaid(t, 'x', 'collapsed'),
      ladderSaid(t, 'x', 'tabbed'),
      ladderSaid(t, 'x', 'hidden'),
      ladderSaid(t, 'x', 'hidden', false),
    ];
    for (const s of all) {
      expect(s).not.toMatch(/[{}]/);
      // a missing key renders as the key itself, which is the other silent failure
      expect(s).not.toMatch(/^(rail|ladder)\./);
    }
  });
});

describe('Mod+Alt+P — the pin', () => {
  it('reads the state back out of the store rather than assuming a flip', () => {
    // synchronous write, so the store already holds the answer — and reading it
    // is what makes this true of a pin something ELSE changed in between
    const c = card();
    sessionStore.setSessions([session(c, 'switchboard')]);

    sessionStore.togglePin(c);
    sayPinToggled(c);
    expect(heard).toEqual(['switchboard pinned']);

    sessionStore.togglePin(c);
    sayPinToggled(c);
    expect(heard).toEqual(['switchboard pinned', 'switchboard unpinned']);
  });

  it('says nothing about a card the rail has never heard of', () => {
    // the rail's "the row is gone: drop the whole errand". A ghost announcement
    // names a session the user cannot find.
    sayPinToggled(card());
    expect(heard).toEqual([]);
  });
});

describe('Mod+Alt+Arrow — the rail order', () => {
  const group: RailGroup = { id: 'g1', name: 'Work', color: 'var(--faint)' };

  it('announces the position the store settled on', () => {
    const [a, b, c] = [card(), card(), card()];
    sessionStore.setGroups([group]);
    sessionStore.setSessions([
      session(a, 'alpha', { groupId: 'g1' }),
      session(b, 'bravo', { groupId: 'g1' }),
      session(c, 'charlie', { groupId: 'g1' }),
    ]);

    const moved = sessionStore.reorderSession(a, 1);
    sayReordered(a, moved);

    expect(moved).toBe(true);
    expect(heard).toEqual(['alpha is now 2 of 3 in Work']);
  });

  it('announces the position it is STILL in when the step was refused', () => {
    const [a, b] = [card(), card()];
    sessionStore.setGroups([group]);
    sessionStore.setSessions([
      session(a, 'alpha', { groupId: 'g1' }),
      session(b, 'bravo', { groupId: 'g1' }),
    ]);

    const moved = sessionStore.reorderSession(a, -1); // already first
    sayReordered(a, moved);

    expect(moved).toBe(false);
    expect(heard).toEqual(['alpha is still 1 of 2 in Work']);
  });

  it('calls the loose bucket what the rail calls it', () => {
    const [a, b] = [card(), card()];
    sessionStore.setSessions([session(a, 'alpha'), session(b, 'bravo')]);

    sayReordered(a, sessionStore.reorderSession(a, 1));
    expect(heard).toEqual(['alpha is now 2 of 2 in Ungrouped']);
  });

  it('names an auto-group by its leaf, the way its own card header does', () => {
    // two sessions in one folder cluster on their own (E12-05), and the bucket key
    // is the whole path — reading that out would be a sentence nobody can follow
    const [a, b] = [card(), card()];
    const folder = 'C:/Projects/shared-repo';
    sessionStore.setSessions([
      session(a, 'alpha', { folder }),
      session(b, 'bravo', { folder }),
    ]);

    sayReordered(a, sessionStore.reorderSession(a, 1));
    expect(heard).toEqual(['alpha is now 2 of 2 in shared-repo']);
  });

  it('stays silent about a card that has left the rail', () => {
    sayReordered(card(), true);
    expect(heard).toEqual([]);
  });
});

describe('Mod+Shift+Arrow — the ladder', () => {
  /** a card sitting on a rung, ready to be stepped */
  const on = (rung: Ladder, title = 'switchboard'): string => {
    const c = card();
    sessionStore.setSessions([session(c, title)]);
    sessionStore.setPresentation(c, { ladder: rung });
    return c;
  };

  it('announces the rung the transition settled on, once it is over', async () => {
    // `stepCardLadder` resolves when the move is FINISHED, so the rung read here
    // is the one the store committed to
    const c = on('expanded');
    stepLadderAloud(c, 'down', async () => {
      await Promise.resolve(); // the dockview half, as a round trip
      sessionStore.setPresentation(c, { ladder: 'collapsed' });
    });
    await flush();
    expect(heard).toEqual(['switchboard collapsed']);
  });

  it('claims nothing while the transition is still in flight', async () => {
    const c = on('hidden');
    let land = (): void => {};
    stepLadderAloud(c, 'up', () => new Promise<void>((res) => (land = res)));
    await flush();
    expect(heard).toEqual([]); // nothing said yet

    sessionStore.setPresentation(c, { ladder: 'tabbed' });
    land();
    await flush();
    expect(heard).toEqual(['switchboard stacked with the tabbed sessions']);
  });

  it('announces where it ENDED, not what the key asked for', async () => {
    // `toTabbed` can land somewhere else entirely, and a predicted rung would be
    // a confident lie — which §5.32 calls worse than saying nothing
    const c = on('hidden');
    stepLadderAloud(c, 'up', () => {
      sessionStore.setPresentation(c, { ladder: 'expanded' }); // not 'tabbed'
    });
    await flush();
    expect(heard).toEqual(['switchboard expanded']);
  });

  it('SAYS SO when the transition moved nothing at all', async () => {
    // THE CASE THAT REWROTE THIS FUNCTION. `moveCardToRung` bails without writing
    // a rung when a transition is already in flight for that card, and `toTabbed`
    // bails when the card's record vanishes under it. The first version watched
    // the STORE for a rung change, so a bail left a listener armed for good — and
    // the next rung change from anywhere (the strip row, the card header, a layout
    // sweep moving a dozen cards) was then announced as this keypress's outcome.
    // Waiting on the command's own promise ends the errand either way.
    const c = on('collapsed');
    stepLadderAloud(c, 'up', () => {
      /* refused: laddering guard. Nothing is written. */
    });
    await flush();
    expect(heard).toEqual(['switchboard is already collapsed']);

    // ...and nothing is left listening: a later rung change is NOT attributed to
    // the keypress above
    heard = [];
    sessionStore.setPresentation(c, { ladder: 'tabbed' });
    sessionStore.setPresentation(c, { ladder: 'hidden' });
    await flush();
    expect(heard).toEqual([]);
  });

  it('says "already" for the end of the ladder, before the command even runs', async () => {
    // pure functions decide this: a step that reaches the rung it started on
    // cannot be anything but a no-op, so there is nothing to wait for
    const c = on('hidden');
    stepLadderAloud(c, 'down', () => {}); // hidden is the bottom
    expect(heard).toEqual(['switchboard is already hidden']); // synchronous

    sessionStore.setPresentation(c, { ladder: 'expanded' });
    heard = [];
    stepLadderAloud(c, 'up', () => {}); // expanded is the top
    expect(heard).toEqual(['switchboard is already expanded']);
  });

  it('uses the name the session has NOW, not the one it had when the key went down', async () => {
    const c = on('hidden', 'old name');
    stepLadderAloud(c, 'up', () => {
      sessionStore.setSessions([session(c, 'renamed mid-move')]);
      sessionStore.setPresentation(c, { ladder: 'tabbed' });
    });
    await flush();
    expect(heard).toEqual(['renamed mid-move stacked with the tabbed sessions']);
  });

  it('drops the errand when the session ends mid-move', async () => {
    // the rail's guard, for the rail's reason: the announcement would name a
    // session that is no longer anywhere the user can look
    const c = on('hidden');
    stepLadderAloud(c, 'up', () => {
      sessionStore.setPresentation(c, { ladder: 'tabbed' }); // it landed...
      sessionStore.setSessions([]); // ...and then the session ended
    });
    await flush();
    expect(heard).toEqual([]);
  });

  it('runs the command even for a card the rail has forgotten', async () => {
    // the VOICE is the optional half. A missing title must not swallow the
    // keystroke — fail-open (PHILOSOPHY §3): our breakage never blocks a session.
    let ran = 0;
    stepLadderAloud(card(), 'down', () => {
      ran++;
    });
    await flush();
    expect(ran).toBe(1);
    expect(heard).toEqual([]);
  });

  it('reports the state a FAILED command left behind, and never rejects', async () => {
    // Two claims, and the second one needs its own listener to be worth anything:
    // `expect(heard)` alone is satisfied with the catch deleted, and the only thing
    // that would go red is vitest's file-level unhandled-rejection report — which
    // gets attributed to whichever test happens to be running.
    const rejections: unknown[] = [];
    const onRejection = (err: unknown): void => {
      rejections.push(err);
    };
    process.on('unhandledRejection', onRejection);
    try {
      const c = on('expanded');
      stepLadderAloud(c, 'down', () => Promise.reject(new Error('dockview said no')));
      await flush();
      // the command failed, so the card did not move — and that is what it says,
      // rather than going silent on a keypress the user made
      expect(heard).toEqual(['switchboard is already expanded']);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
    expect(rejections).toEqual([]);
  });

  it('reports the rung a command wrote before it threw', async () => {
    // the other half of the same argument: a throw AFTER the write still moved the
    // card, so the store — not the promise's fate — decides what is said
    const c = on('expanded');
    stepLadderAloud(c, 'down', () => {
      sessionStore.setPresentation(c, { ladder: 'collapsed' });
      return Promise.reject(new Error('threw on the way out'));
    });
    await flush();
    expect(heard).toEqual(['switchboard collapsed']);
  });

  it('a throwing subscriber never becomes an unhandled rejection out of the chord', async () => {
    // The whole path, fail-open end to end: `announce` catches the subscriber and
    // the chain's trailing catch is there for anything left (a malformed ICU string
    // building the sentence, which cannot be provoked from here without mocking the
    // catalog). Either way a keydown handler must not leave a rejection behind.
    const rejections: unknown[] = [];
    const onRejection = (err: unknown): void => {
      rejections.push(err);
    };
    process.on('unhandledRejection', onRejection);
    try {
      resetAnnouncementsForTest();
      subscribeAnnouncements(() => {
        throw new Error('a listener with a bug');
      });
      const c = on('expanded');
      stepLadderAloud(c, 'down', () => {
        sessionStore.setPresentation(c, { ladder: 'collapsed' });
      });
      await flush();
    } finally {
      process.off('unhandledRejection', onRejection);
    }
    expect(rejections).toEqual([]);
  });
});

describe('the four palette commands that jump to a named rung (#941)', () => {
  /** a card sitting on a rung, ready to be jumped */
  const on = (rung: Ladder, title = 'switchboard'): string => {
    const c = card();
    sessionStore.setSessions([session(c, title)]);
    sessionStore.setPresentation(c, { ladder: rung });
    return c;
  };

  // ONE CASE PER COMMAND, driven through the rung each one asks for, because the
  // defect was per-command: `session.collapse`, `session.tabbed` and
  // `session.expand` go through `deps.setLadder` and `session.hide` through
  // `deps.hideCard`, and all four were silent.

  it('session.collapse says the strip it landed on', async () => {
    const c = on('expanded');
    setLadderAloud(c, 'collapsed', () => {
      sessionStore.setPresentation(c, { ladder: 'collapsed' });
    });
    await flush();
    expect(heard).toEqual(['switchboard collapsed']);
  });

  it('session.tabbed waits for the round trip before it claims anything', async () => {
    // `toTabbed` is async: the panel has to be moved into the shared group, so
    // the only honest moment to read the rung is when that is over
    const c = on('expanded');
    let land = (): void => {};
    setLadderAloud(c, 'tabbed', () => new Promise<void>((res) => (land = res)));
    await flush();
    expect(heard).toEqual([]); // nothing said yet

    sessionStore.setPresentation(c, { ladder: 'tabbed' });
    land();
    await flush();
    expect(heard).toEqual(['switchboard stacked with the tabbed sessions']);
  });

  it('session.expand says the card came back', async () => {
    const c = on('tabbed');
    setLadderAloud(c, 'expanded', async () => {
      await Promise.resolve(); // `revealCardPanel`, as a round trip
      sessionStore.setPresentation(c, { ladder: 'expanded' });
    });
    await flush();
    expect(heard).toEqual(['switchboard expanded']);
  });

  it('session.hide names the way back, because the keyboard has none', async () => {
    const c = on('expanded');
    setLadderAloud(c, 'hidden', () => {
      sessionStore.setPresentation(c, { ladder: 'hidden' });
    });
    await flush();
    expect(heard).toEqual([
      'switchboard hidden, still running \u2014 use Go to switchboard in the command list to bring it back',
    ]);
  });

  it('says "already <rung>" for the refusal a jump has, before the command runs', () => {
    // A JUMP'S REFUSAL IS NOT A STEP'S. `moveCardToRung` returns early when the
    // card is already on the rung asked for, and that \u2014 not the end of the
    // ladder \u2014 is the no-op worth announcing here. Knowable up front, from the
    // rung read before `run`, so there is nothing to wait for.
    const c = on('hidden');
    setLadderAloud(c, 'hidden', () => {});
    expect(heard).toEqual(['switchboard is already hidden']); // synchronous
  });

  it('a refusal still says "already", not the one-way-door sentence', () => {
    // the recovery route is news about a card that JUST left the workspace; a
    // card that was already gone is not what the user asked about
    const c = on('hidden');
    setLadderAloud(c, 'hidden', () => {});
    expect(heard[0]).not.toContain('still running');
  });

  it('says where the card ACTUALLY is when the jump moved nothing', async () => {
    // the `laddering` guard: a jump fired while a transition is in flight is
    // refused without writing a rung, and silence there is indistinguishable
    // from a palette entry that did not run at all
    const c = on('expanded');
    setLadderAloud(c, 'tabbed', () => {
      /* refused. Nothing is written. */
    });
    await flush();
    expect(heard).toEqual(['switchboard is already expanded']);
  });

  it('runs the command even for a card the rail has forgotten', async () => {
    // fail-open, exactly as the step path is: the voice is the optional half
    let ran = 0;
    setLadderAloud(card(), 'collapsed', () => {
      ran++;
    });
    await flush();
    expect(ran).toBe(1);
    expect(heard).toEqual([]);
  });

  it('uses the name the session has NOW, and drops the errand if it ended', async () => {
    const c = on('expanded', 'old name');
    setLadderAloud(c, 'collapsed', () => {
      sessionStore.setSessions([session(c, 'renamed mid-move')]);
      sessionStore.setPresentation(c, { ladder: 'collapsed' });
    });
    await flush();
    expect(heard).toEqual(['renamed mid-move collapsed']);

    heard = [];
    const gone = on('expanded');
    setLadderAloud(gone, 'collapsed', () => {
      sessionStore.setPresentation(gone, { ladder: 'collapsed' });
      sessionStore.setSessions([]);
    });
    await flush();
    expect(heard).toEqual([]);
  });

  it('reports the state a FAILED jump left behind, and never rejects', async () => {
    const rejections: unknown[] = [];
    const onRejection = (err: unknown): void => {
      rejections.push(err);
    };
    process.on('unhandledRejection', onRejection);
    try {
      const c = on('expanded');
      setLadderAloud(c, 'tabbed', () => Promise.reject(new Error('dockview said no')));
      await flush();
      expect(heard).toEqual(['switchboard is already expanded']);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
    expect(rejections).toEqual([]);
  });
});

describe('the announcer is not this module\u2019s private channel', () => {
  it('shares the region with anything else that ever needs it', () => {
    // #581's brief was a GLOBAL region, not a chord-specific one: the next
    // keyboard gesture with no surface of its own should not need a second
    announce('some other surface, later');
    expect(heard).toEqual(['some other surface, later']);
  });
});
