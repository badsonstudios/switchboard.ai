import { describe, it, expect, vi } from 'vitest';
import type { Mock } from 'vitest';
import { buildCommands, CommandDeps } from './command-set';
import { Command, CommandContext, dispatch } from './commands';
import { TERMINAL_ACCELERATORS } from '../../../shared/terminal-accelerators';
import en from '../../../shared/i18n/locales/en.json';
import { LAYOUT_MODES } from './layout-mode';
import { paletteRows } from './palette';

// The three the tests reach for by name have to be MOCKS, not just members of
// `CommandDeps` — `expect(d.openAbout).toHaveBeenCalledOnce()` is only a real
// assertion if the type says so.
//
// `setLayoutMode` goes one step further and carries its SIGNATURE, because the
// layout-mode test reads the arguments it recorded. `ReturnType<typeof vi.fn>`
// records `any[]`, so `.mock.calls.map((c) => c[0])` compared against
// `LAYOUT_MODES` would compile no matter what the commands actually passed
// (#255 T4).
type DepMocks = Record<
  'focusCard' | 'jumpToNextAttention' | 'openAbout',
  ReturnType<typeof vi.fn>
> & { setLayoutMode: Mock<CommandDeps['setLayoutMode']> };

function deps(): CommandDeps & DepMocks {
  return {
    focusCard: vi.fn(),
    newSession: vi.fn(),
    closeCard: vi.fn(),
    closeAllCards: vi.fn(),
    togglePin: vi.fn(),
    reorderSession: vi.fn(),
    toggleCardView: vi.fn(),
    popOutCard: vi.fn(),
    hideCard: vi.fn(),
    setLadder: vi.fn(),
    stepLadder: vi.fn(),
    setGlobalFocusPolicy: vi.fn(),
    setSessionFocusPolicy: vi.fn(),
    setLayoutMode: vi.fn<CommandDeps['setLayoutMode']>(),
    cycleLayoutMode: vi.fn(),
    toggleMaximize: vi.fn(),
    applyLayoutPreset: vi.fn(),
    equalizeLayout: vi.fn(),
    toggleRail: vi.fn(),
    toggleActivityView: vi.fn(),
    toggleEventsDrawer: vi.fn(),
    openPalette: vi.fn(),
    openFind: vi.fn(),
    toggleTabRows: vi.fn(),
    toggleDiffLayout: vi.fn(),
    toggleDocumentOutline: vi.fn(),
    toggleDocumentMeasure: vi.fn(),
    jumpToNextAttention: vi.fn(),
    openAbout: vi.fn(),
    checkForUpdates: vi.fn(),
    openFile: vi.fn(),
    canGoToFile: vi.fn(() => true),
    goToFile: vi.fn(),
    searchFiles: vi.fn(),
    reportProblem: vi.fn(),
    featureRequest: vi.fn(),
    userManual: vi.fn(),
  showPerfSummary: vi.fn(),
    closeAllDocuments: vi.fn(),
    openSettings: vi.fn<CommandDeps['openSettings']>(),
    openMcpManager: vi.fn(),
    dispatchTemplates: [],
    isPm: () => false,
    dispatchFrom: vi.fn(),
    handContext: vi.fn(),
    canHandContext: vi.fn(() => true),
  };
}

const ctxWith = (
  ids: string[],
  active: string | null = null,
  attentionCount = 0,
  activeGroupId: string | null = null,
): CommandContext => ({
  sessions: ids.map((id) => ({ id, title: id })),
  activeCardId: active,
  activeGroupId,
  attentionCount,
});

const byId = (cmds: Command[], id: string): Command => cmds.find((c) => c.id === id)!;

describe('seed command set (E9-01)', () => {
  // ── Settings, and the three aliases onto it (#885) ───────────────────────
  //
  // These four are one dep with four doors, and WHICH SECTION each door lands
  // on is the entire claim the item makes about muscle memory: `Ctrl+Shift+P` →
  // *quiet hours* has been the way in for six weeks and must not become a
  // screen you then have to search. Nothing else can see this — the e2e specs
  // assert the modal is visible, never where it scrolled to — so an alias wired
  // to the wrong section would be green everywhere.
  it('Settings is bound to Mod+, and opens at no section in particular', () => {
    const d = deps();
    const cmds = buildCommands(d);
    const settings = byId(cmds, 'view.settings');
    expect(settings.binding).toBe('Mod+,');
    // `typing-ok` so the File menu's click works with the composer focused
    // (#908); a terminal still keeps the key, which no scope overrides
    expect(settings.scope).toBe('typing-ok');
    settings.run(ctxWith([]));
    expect(d.openSettings).toHaveBeenCalledWith(null);
  });

  it.each([
    ['attention.quietHours', 'attention'],
    ['attention.pushSetup', 'attention'],
    ['view.taskLabelSize', 'appearance'],
    // #1804: "new sessions start in" is the first thing on the Sessions tab
    ['session.newSessionMode', 'sessions'],
    ['session.pmSettings', 'pm'],
  ])('%s still works, and lands on the %s section', (id, section) => {
    const d = deps();
    const cmds = buildCommands(d);
    const cmd = byId(cmds, id);
    // the alias keeps its own title, so typing "quiet" in the palette still
    // finds something — folding these into one `Settings…` entry would leave
    // anyone who searches by what they WANT with an empty list
    expect(cmd.titleKey).not.toBe('commands.settings');
    cmd.run(ctxWith([]));
    expect(d.openSettings).toHaveBeenCalledWith(section);
  });

  // Ctrl+P (issue 2093). What it does in a terminal is `dispatch`'s rule and is
  // asserted through it, because the chord being bound at all is what is new.
  describe('Go to file', () => {
    const key = (target: Element | null) => ({
      key: 'p',
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      target,
    });
    const el = (tag: string, inTerminal = false): Element =>
      ({ tagName: tag, closest: (s: string) => (inTerminal && s === '.xterm' ? {} : null) }) as unknown as Element;

    it('fires from the prompt box and from an open file, and never from a terminal', () => {
      const d = deps();
      const cmds = buildCommands(d);
      const press = (target: Element | null) => dispatch(key(target), cmds, ctxWith(['a'], 'a'), 'other').outcome;
      expect(press(null)).toBe('ran');
      expect(press(el('TEXTAREA'))).toBe('ran');
      expect(d.goToFile).toHaveBeenCalledTimes(2);
      expect(press(el('TEXTAREA', true))).toBe('unmatched');
      expect(d.goToFile).toHaveBeenCalledTimes(2);
      expect(TERMINAL_ACCELERATORS.some((a) => a.binding === 'Mod+P')).toBe(false);
    });

    it('asks about the popped-out session it was pressed in, and is greyed without a folder', () => {
      const d = deps();
      const cmd = byId(buildCommands(d), 'view.goToFile');
      cmd.run({ ...ctxWith(['a', 'b'], null), popoutCardId: 'b' });
      expect(d.goToFile).toHaveBeenLastCalledWith('b');
      cmd.run(ctxWith(['a'], 'a'));
      expect(d.goToFile).toHaveBeenLastCalledWith(null);
      vi.mocked(d.canGoToFile).mockReturnValue(false);
      expect(cmd.enabled?.(ctxWith([]))).toBe(false);
      expect(cmd.disabledReasonKey).toBe('commands.disabled.noSessionFolder');
    });
  });

  it('Ctrl+Shift+F searches across files, from a text box too, and is never taken from a terminal (issue 2094)', () => {
    const d = deps();
    const cmds = buildCommands(d);
    const cmd = byId(cmds, 'view.search');
    expect(cmds.filter((c) => c.binding === 'Mod+Shift+F')).toEqual([cmd]);
    expect(TERMINAL_ACCELERATORS.some((a) => a.binding === 'Mod+Shift+F')).toBe(false);
    // the selected text is in the window the key was pressed in
    const page = {} as Document;
    cmd.run({ ...ctxWith(['a', 'b'], null), popoutCardId: 'b', page });
    expect(d.searchFiles).toHaveBeenLastCalledWith('b', page);
    cmd.run(ctxWith([]));
    expect(d.searchFiles).toHaveBeenLastCalledWith(null, undefined);
  });

  it('binds Ctrl+1..9 to the first nine sessions in rail order', () => {
    const d = deps();
    const cmds = buildCommands(d);
    const ctx = ctxWith(['a', 'b', 'c']);
    byId(cmds, 'session.jump.2').run(ctx);
    expect(d.focusCard).toHaveBeenCalledWith('b');
    expect(byId(cmds, 'session.jump.9').binding).toBe('Mod+9');
  });

  it('a jump past the end of the list is disabled, not a no-op crash', () => {
    const cmds = buildCommands(deps());
    const ctx = ctxWith(['a', 'b']);
    expect(byId(cmds, 'session.jump.2').enabled?.(ctx)).toBe(true);
    expect(byId(cmds, 'session.jump.3').enabled?.(ctx)).toBe(false);
    expect(byId(cmds, 'session.jump.3').disabledReasonKey).toBeTruthy();
  });

  it('next/previous wrap at both ends', () => {
    const d = deps();
    const cmds = buildCommands(d);
    byId(cmds, 'session.next').run(ctxWith(['a', 'b', 'c'], 'c'));
    expect(d.focusCard).toHaveBeenLastCalledWith('a');
    byId(cmds, 'session.prev').run(ctxWith(['a', 'b', 'c'], 'a'));
    expect(d.focusCard).toHaveBeenLastCalledWith('c');
  });

  it('next/previous with nothing focused enter the list from the matching end', () => {
    const d = deps();
    const cmds = buildCommands(d);
    byId(cmds, 'session.next').run(ctxWith(['a', 'b'], null));
    expect(d.focusCard).toHaveBeenLastCalledWith('a');
    byId(cmds, 'session.prev').run(ctxWith(['a', 'b'], null));
    expect(d.focusCard).toHaveBeenLastCalledWith('b');
  });

  it('card commands are disabled with no focused session', () => {
    const cmds = buildCommands(deps());
    const empty = ctxWith(['a'], null);
    for (const id of ['session.close', 'session.popOut', 'view.changes', 'session.pin']) {
      expect(byId(cmds, id).enabled?.(empty)).toBe(false);
    }
    expect(byId(cmds, 'session.close').enabled?.(ctxWith(['a'], 'a'))).toBe(true);
  });

  it('close routes through the card closer (which confirms) — never a bare close', () => {
    const d = deps();
    byId(buildCommands(d), 'session.close').run(ctxWith(['a'], 'a'));
    // (false: pressed in the main window, so the question is asked there)
    expect(d.closeCard).toHaveBeenCalledWith('a', false);
  });

  // ── §5.8's PINNING contract (E9-09) ────────────────────────────

  it('pin is ONE command on the ACTIVE card, not a pin/unpin pair', () => {
    // §5.8: "pin/unpin is one gesture". A pair would also have to fight over
    // the chord — the contribution builder dedupes by binding, so the second
    // would silently lose it.
    const d = deps();
    const cmds = buildCommands(d);
    expect(cmds.filter((c) => c.id.startsWith('session.pin')).length).toBe(1);
    expect(byId(cmds, 'session.pin').binding).toBe('Mod+Alt+P');
    byId(cmds, 'session.pin').run(ctxWith(['a', 'b'], 'b'));
    expect(d.togglePin).toHaveBeenCalledWith('b');
  });

  it('the reorder PAIR steps the active card inside its own group (#559)', () => {
    // A pair where pinning is a single toggle, because this is a STEP and not
    // a state — there is no one gesture that could carry both directions. The
    // chords sit one modifier away from the ladder's, which move the CARD
    // rather than the row.
    const d = deps();
    const cmds = buildCommands(d);
    expect(byId(cmds, 'session.reorder.up').binding).toBe('Mod+Alt+ArrowUp');
    expect(byId(cmds, 'session.reorder.down').binding).toBe('Mod+Alt+ArrowDown');
    byId(cmds, 'session.reorder.up').run(ctxWith(['a', 'b'], 'b'));
    expect(d.reorderSession).toHaveBeenCalledWith('b', 'up');
    byId(cmds, 'session.reorder.down').run(ctxWith(['a', 'b'], 'b'));
    expect(d.reorderSession).toHaveBeenCalledWith('b', 'down');
  });

  it('every arrangement has a command, and "make them even" has one too (#1147)', () => {
    // the top bar draws five of the six as pictures; the command list is
    // where all six are in words, so nothing is in the mouse alone
    const d = deps();
    const cmds = buildCommands(d);
    for (const preset of ['single', 'columns2', 'columns3', 'rows', 'grid'] as const) {
      byId(cmds, `layout.preset.${preset}`).run(ctxWith([], null));
      expect(d.applyLayoutPreset).toHaveBeenLastCalledWith(preset);
    }
    expect(d.applyLayoutPreset).toHaveBeenCalledTimes(5);
    byId(cmds, 'layout.equalize').run(ctxWith([], null));
    expect(d.equalizeLayout).toHaveBeenCalledTimes(1);
  });

  it('close-all routes to the bulk closer and has NO binding', () => {
    // closing every session at once must not be reachable by mistyping a chord
    const d = deps();
    const cmds = buildCommands(d);
    expect(byId(cmds, 'session.closeAll').binding).toBeUndefined();
    byId(cmds, 'session.closeAll').run(ctxWith(['a', 'b'], 'a'));
    expect(d.closeAllCards).toHaveBeenCalledTimes(1);
    // ...and it is the WORKSPACE it acts on, so it needs sessions rather than a
    // focused one — the opposite precondition from every other card command
    expect(byId(cmds, 'session.closeAll').enabled?.(ctxWith(['a'], null))).toBe(true);
    expect(byId(cmds, 'session.closeAll').enabled?.(ctxWith([], null))).toBe(false);
  });

  // ── §5.8's presentation ladder (E9-05) ──────────────────────────────────

  it('the two ladder bindings step the ACTIVE card, one rung per press', () => {
    const d = deps();
    const cmds = buildCommands(d);
    expect(byId(cmds, 'session.ladder.down').binding).toBe('Mod+Shift+ArrowDown');
    expect(byId(cmds, 'session.ladder.up').binding).toBe('Mod+Shift+ArrowUp');
    byId(cmds, 'session.ladder.down').run(ctxWith(['a'], 'a'));
    expect(d.stepLadder).toHaveBeenCalledWith('a', 'down');
    byId(cmds, 'session.ladder.up').run(ctxWith(['a'], 'a'));
    expect(d.stepLadder).toHaveBeenCalledWith('a', 'up');
  });

  it('each rung has its own palette entry, naming that rung', () => {
    // the invariant this item is written against: hiding chrome never removes
    // capability, so every rung is reachable by name and not only by counting
    // keystrokes
    const rungs: Array<[string, string]> = [
      ['session.expand', 'expanded'],
      ['session.collapse', 'collapsed'],
      ['session.tabbed', 'tabbed'],
    ];
    for (const [id, rung] of rungs) {
      const d = deps();
      const cmd = byId(buildCommands(d), id);
      // PALETTE-ONLY, and #941 turns on it: the step chords are the key path, so
      // the only user of these four is somebody who typed a title in the palette
      // and pressed Enter — which is why they needed a voice of their own.
      expect(cmd.binding, id).toBeUndefined();
      cmd.run(ctxWith(['a'], 'a'));
      expect(d.setLadder).toHaveBeenCalledWith('a', rung);
    }
    // and hide stays on its own dep — it is the one with a different history
    const d = deps();
    expect(byId(buildCommands(d), 'session.hide').binding).toBeUndefined();
    byId(buildCommands(d), 'session.hide').run(ctxWith(['a'], 'a'));
    expect(d.hideCard).toHaveBeenCalledWith('a');
  });

  it('every ladder command is disabled with no focused session, and never steals typing', () => {
    const cmds = buildCommands(deps());
    const empty = ctxWith(['a'], null);
    for (const id of [
      'session.ladder.down',
      'session.ladder.up',
      'session.expand',
      'session.collapse',
      'session.tabbed',
      'session.hide',
    ]) {
      expect(byId(cmds, id).enabled?.(empty), id).toBe(false);
      expect(byId(cmds, id).enabled?.(ctxWith(['a'], 'a')), id).toBe(true);
      // Ctrl+Shift+Arrow is a selection key in a text field and a real
      // keystroke in a terminal: 'app' scope is what keeps both of them
      expect(byId(cmds, id).scope, id).toBe('app');
    }
  });

  it('the tab-rows command routes to its dep (palette-only, no binding)', () => {
    const d = deps();
    const cmds = buildCommands(d);
    expect(byId(cmds, 'view.tabRows').binding).toBeUndefined();
    byId(cmds, 'view.tabRows').run(ctxWith([]));
    expect(d.toggleTabRows).toHaveBeenCalledOnce();
  });

  it('the diff-layout command routes to its dep, and needs no card (#532)', () => {
    const d = deps();
    const cmds = buildCommands(d);
    const cmd = byId(cmds, 'view.diffLayout');
    expect(cmd.binding).toBeUndefined(); // palette-only, like the tab-rows one
    // the preference is the WORKSPACE's — every open Changes tab changes with
    // it — so an empty workspace must still be able to run it
    expect(cmd.enabled).toBeUndefined();
    cmd.run(ctxWith([]));
    expect(d.toggleDiffLayout).toHaveBeenCalledOnce();
  });

  it('rail toggle and new session need no session at all', () => {
    const cmds = buildCommands(deps());
    expect(byId(cmds, 'view.rail').enabled).toBeUndefined();
    expect(byId(cmds, 'session.new').enabled).toBeUndefined();
  });

  it('find.open opens the bar on the FOCUSED card, and is dead with nothing focused', () => {
    // Surface-scoped: §5.31's bar belongs to whatever is being read, and
    // opening one over nothing is worse than the key doing nothing.
    const d = deps();
    const cmds = buildCommands(d);
    const find = byId(cmds, 'find.open');
    expect(find.binding).toBe('Mod+F');
    expect(find.enabled?.({ sessions: [], activeCardId: null, activeGroupId: null, attentionCount: 0 })).toBe(
      false,
    );
    find.run({ sessions: [], activeCardId: 'card-7', activeGroupId: null, attentionCount: 0 });
    expect(d.openFind).toHaveBeenCalledWith('card-7');
  });

  it('find.open also takes a focused DOCUMENT — the #533 half of that sentence', () => {
    // The bug this closed: `enabled` was `activeCardId !== null`, and a `doc-`
    // panel answers null — so Ctrl+F over a document was a DISABLED command
    // that ran nothing at all, however good the viewer's own find was.
    const d = deps();
    const find = byId(buildCommands(d), 'find.open');
    const overDoc = {
      sessions: [],
      activeCardId: null,
      activeDocumentId: 'doc-3',
      activeGroupId: null,
      attentionCount: 0,
    };
    expect(find.enabled?.(overDoc)).toBe(true);
    find.run(overDoc);
    expect(d.openFind).toHaveBeenCalledWith('doc-3');
  });

  it('file.save is there only when files can be edited, and acts on the editor in front (E43 step 5)', () => {
    expect(buildCommands(deps()).some((c) => c.id === 'file.save')).toBe(false);
    const saveFile = vi.fn();
    const save = byId(
      buildCommands({ ...deps(), saveFile, canSaveFile: (id) => id === 'doc-3' }),
      'file.save'
    );
    expect(save.binding).toBe('Mod+S');
    // typing in the editor is exactly when it is pressed
    expect(save.scope).toBe('typing-ok');
    const over = (activeDocumentId: string | null) => ({
      sessions: [],
      activeCardId: null,
      activeDocumentId,
      activeGroupId: null,
      attentionCount: 0,
    });
    expect(save.enabled?.(over(null))).toBe(false);
    expect(save.enabled?.(over('doc-4'))).toBe(false);
    expect(save.enabled?.(over('doc-3'))).toBe(true);
    save.run(over('doc-3'));
    expect(saveFile).toHaveBeenCalledWith('doc-3');
  });

  it("the number keys and next/previous count the showing project's sessions only (issue 2252)", () => {
    const d = deps();
    const all = buildCommands(d);
    const s = (id: string) => ({ id, title: id }) as never;
    const ctx = {
      sessions: [s('x'), s('a'), s('y'), s('b')],
      showing: [s('a'), s('b')],
      activeCardId: 'b',
      activeGroupId: null,
      attentionCount: 0,
    };
    byId(all, 'session.jump.2').run(ctx);
    expect(d.focusCard).toHaveBeenLastCalledWith('b');
    // there is no third one here, though the list has four
    expect(byId(all, 'session.jump.3').enabled?.(ctx)).toBe(false);
    byId(all, 'session.next').run(ctx);
    expect(d.focusCard).toHaveBeenLastCalledWith('a');
    // a card of another project in front (a pop-out): in at the end it came from
    byId(all, 'session.prev').run({ ...ctx, activeCardId: 'x' });
    expect(d.focusCard).toHaveBeenLastCalledWith('b');
  });

  it('find.open also takes a focused DIFF PANEL (#1054)', () => {
    // The same bug one panel kind over: a `gitdiff-` panel is neither a card
    // nor a document, both resolvers answered null, and Ctrl+F over a diff in
    // its own panel was a disabled command.
    const d = deps();
    const find = byId(buildCommands(d), 'find.open');
    const overDiff = {
      sessions: [],
      activeCardId: null,
      activeDiffPanelId: 'gitdiff-2',
      activeGroupId: null,
      attentionCount: 0,
    };
    expect(find.enabled?.(overDiff)).toBe(true);
    find.run(overDiff);
    expect(d.openFind).toHaveBeenCalledWith('gitdiff-2');
  });

  it('a popped-out diff panel wins over the card active back in the grid (#1054)', () => {
    // Both are live only when the keystroke came from the panel's own window;
    // opening the bar on the card would put it in a window nobody is looking at.
    const d = deps();
    const find = byId(buildCommands(d), 'find.open');
    find.run({
      sessions: [],
      activeCardId: 'card-7',
      activeDiffPanelId: 'gitdiff-2',
      activeGroupId: null,
      attentionCount: 0,
    });
    expect(d.openFind).toHaveBeenCalledWith('gitdiff-2');
  });

  it('only these commands may fire while the user is typing, and they are named', () => {
    // The rule is *never steal a keystroke a text surface should get*, and the
    // list of chords that qualify is short and closed. `palette.open` (E9-02)
    // is the fail-open route to everything else; `find.open` (P2-E17-02,
    // §5.31) joined it because Mod+F is not a text-editing key on any platform
    // we ship, and Ctrl+F that does nothing from the composer would be the
    // headline gesture dead where the caret usually is.
    //
    // `view.openFile` joined them in #569, and for BOTH halves of the rule:
    // Mod+O is not a text-editing key either, and — the half that actually
    // forced it — the File menu's click runs this same command down the
    // accelerator channel. A menu click is not typing, and gating it on focus
    // made File > Open File… do nothing at all with the composer focused, which
    // is the most likely moment anyone reaches for it. Proven by
    // `e2e/file-menu.spec.ts`'s composer test, which fails without the scope.
    //
    // `app.reportProblem` joined them in #815, and for the half that forced
    // `view.openFile` rather than the key half: the Help menu delivers it down
    // this identical accelerator channel, and the most likely moment anyone
    // reaches for "report a problem" is while something is going wrong in the
    // composer they are focused on. It claims NO binding at all, so the "is this
    // a text-editing key?" question never arises for it.
    //
    // `view.settings` joined them in #908, for `view.openFile`'s reasons: File ▸
    // Settings… rides the same accelerator channel, a menu click is not typing,
    // and Mod+, is not a text-editing key. Proven by `e2e/file-menu.spec.ts`'s
    // Settings test, which fails without the scope.
    //
    // `app.perfSummary` joined them in #923, for `app.reportProblem`'s reasons
    // and one sharper one: it reports on responsiveness, and the moment anyone
    // wants it is the moment typing feels slow — i.e. with the composer
    // focused. A reading you cannot take from the surface you are complaining
    // about is a reading taken after the moment has passed. It claims no
    // binding either.
    //
    // `app.featureRequest` joined them in #1008, for `app.reportProblem`'s
    // reasons exactly — the Help menu delivers it down this same accelerator
    // channel, and the moment anyone thinks "I wish it did X" is the moment
    // they are using the app, very often with a composer focused. No binding.
    //
    // `app.userManual` joined them with Help ▸ User manual, the same way: the
    // menu delivers it down the accelerator channel, and the moment anyone
    // wants the manual is the moment they are stuck in front of a composer.
    //
    // `view.goToFile` joined them with quick-open (issue 2093), for `find.open`'s
    // reasons: Mod+P does nothing in a text box of ours, and the prompt box and an
    // open file are where you are when you want another one.
    //
    // `view.search` joined them with the Search view (issue 2094), for the same
    // reasons, and with one more: what is selected in the file fills its box.
    //
    // Anything else in this list is a bug — and NO scope whatsoever fires inside
    // a terminal (proven in commands.test.ts), which is what leaves the hosted
    // CLI's own `ctrl+o` alone.
    const typingOk = buildCommands(deps()).filter((c) => c.scope === 'typing-ok');
    expect(typingOk.map((c) => c.id).sort()).toEqual([
      'app.featureRequest',
      'app.perfSummary',
      'app.reportProblem',
      'app.userManual',
      'find.open',
      'palette.open',
      'view.goToFile',
      'view.openFile',
      'view.search',
      'view.settings',
    ]);
  });

  it('Close all documents is palette-only, and greys out with nothing to close (#543)', () => {
    // The answer to the accretion #530 opened: with the peek slot gone, thirty
    // opened files are thirty tabs and the only way out was thirty clicks.
    const d = deps();
    const cmd = byId(buildCommands(d), 'view.closeAllDocuments');

    // UNBOUND, like `session.closeAll`: shutting every document at once is not
    // a thing to reach by mistyping a chord.
    expect(cmd.binding).toBeUndefined();
    expect(cmd.scope).toBe('app');

    // COUNTED, not merely "are documents open": the count is of the CLOSABLE
    // ones, so a workspace whose only document is popped out (and therefore
    // spared — see lib/document-panels' closableDocuments) greys this out and
    // says why, instead of running and appearing broken.
    const none: CommandContext = { ...ctxWith([]), closableDocumentCount: 0 };
    expect(cmd.enabled?.(none)).toBe(false);
    expect(cmd.disabledReasonKey).toBe('commands.disabled.noDocuments');

    // ...and a context that never heard of documents at all (every unit harness
    // built before #543) reads as zero rather than throwing.
    expect(cmd.enabled?.(ctxWith([]))).toBe(false);

    const some: CommandContext = { ...ctxWith([]), closableDocumentCount: 3 };
    expect(cmd.enabled?.(some)).toBe(true);
    cmd.run(some);
    expect(d.closeAllDocuments).toHaveBeenCalledTimes(1);
    // it is a DOCUMENT command: no session is touched on the way past
    expect(d.closeAllCards).not.toHaveBeenCalled();
  });

  it('every i18n key a command carries resolves in en.json (the palette shows these)', () => {
    const lookup = (key: string): unknown =>
      key.split('.').reduce<unknown>((node, part) => {
        if (node && typeof node === 'object' && part in node) {
          return (node as Record<string, unknown>)[part];
        }
        return undefined;
      }, en);
    for (const c of buildCommands(deps())) {
      for (const key of [c.titleKey, c.categoryKey, c.disabledReasonKey]) {
        if (!key) continue;
        expect(typeof lookup(key), `missing i18n key: ${key} (command ${c.id})`).toBe('string');
      }
    }
  });

  it('the build identity is reachable from the palette, with no key of its own (E15-15)', () => {
    // §5.8: the palette is the map of what exists. "Which build is this?" is
    // looked up rarely and never in a hurry, so it earns a row and not a chord.
    const d = deps();
    const about = byId(buildCommands(d), 'help.about');
    expect(about.binding).toBeUndefined();
    expect(about.scope).toBe('app');
    about.run(ctxWith([]));
    expect(d.openAbout).toHaveBeenCalledOnce();
  });

  it('binds the attention jump to Ctrl+Space and runs the walk (E9-03)', () => {
    const d = deps();
    const cmds = buildCommands(d);
    const jump = byId(cmds, 'attention.next');
    expect(jump.binding).toBe('Mod+Space');
    jump.run(ctxWith(['a'], 'a', 2));
    expect(d.jumpToNextAttention).toHaveBeenCalledOnce();
  });

  it('the attention jump is unavailable — with a reason — when nothing is waiting', () => {
    const jump = byId(buildCommands(deps()), 'attention.next');
    expect(jump.enabled!(ctxWith(['a'], 'a', 0))).toBe(false);
    expect(jump.enabled!(ctxWith(['a'], 'a', 1))).toBe(true);
    // the palette greys it WITH the reason rather than hiding it (§5.8: the
    // palette is the map of what exists)
    expect(jump.disabledReasonKey).toBe('commands.disabled.emptyQueue');
  });

  it('the attention jump never fires while typing — scope stays app', () => {
    // Ctrl+Space is a real keystroke in a terminal (NUL), so scope 'app' is the
    // only correct answer here and a future edit to 'typing-ok' must fail. #90
    // did NOT change that: it claims the chord in the browser process instead,
    // above the renderer, where nothing competes with the PTY.
    expect(byId(buildCommands(deps()), 'attention.next').scope).toBe('app');
  });

  it('no two commands share a binding', () => {
    const bound = buildCommands(deps())
      .map((c) => c.binding)
      .filter(Boolean);
    expect(new Set(bound).size).toBe(bound.length);
  });

  // #90: the browser process matches these two chords itself, so its copy of
  // the accelerator has to BE the registry's. If someone rebinds the palette
  // and forgets the allowlist, the app would claim the old chord above the
  // renderer and run the command on the new one — a hotkey that works
  // everywhere except a terminal, which is the exact bug #90 fixed.
  it('every terminal accelerator names a real command, with the same binding', () => {
    const all = buildCommands(deps());
    expect(TERMINAL_ACCELERATORS.length).toBeGreaterThan(0);
    for (const a of TERMINAL_ACCELERATORS) {
      const cmd = all.find((c) => c.id === a.commandId);
      expect(cmd, `${a.commandId} is not a registered command`).toBeDefined();
      expect(cmd!.binding, `${a.commandId} binding drifted`).toBe(a.binding);
    }
  });

  // ── no "on submit" setting (#1485) ───────────────────────────────────────
  describe('the removed "on submit" setting', () => {
    it('has no palette entry at any level — sending a prompt never moves a card', () => {
      // Dan, #1485: the setting that folded a card away on submit is gone, and
      // must not come back. Its entries were presentation.policy.*,
      // session.policy.* and group.policy.*, titled "on submit".
      const cmds = buildCommands(deps());
      const ids = cmds.map((c) => c.id);
      expect(ids.filter((id) => /^(presentation|session|group)\.policy\./.test(id))).toEqual([]);
      expect(ids.filter((id) => /auto-(collapse|hide)|always-visible/.test(id))).toEqual([]);
    });

    it('the focus-policy entries that remain claim no keybinding', () => {
      // a preference is not a per-minute action; the palette is the keyboard path
      const cmds = buildCommands(deps());
      for (const c of cmds.filter((c) => c.id.includes('olicy'))) {
        expect(c.binding, `${c.id} took a binding`).toBeUndefined();
      }
    });
  });

  describe('layout modes (E9-07)', () => {
    it('names every mode in the palette, and none of the three takes a key', () => {
      const cmds = buildCommands(deps());
      for (const mode of LAYOUT_MODES) {
        const c = byId(cmds, `layout.mode.${mode}`);
        expect(c.binding, `${mode} took a binding`).toBeUndefined();
        expect(c.scope).toBe('app');
      }
    });

    it('each entry switches to the mode it names — never a cycle in disguise', () => {
      const d = deps();
      const cmds = buildCommands(d);
      for (const mode of LAYOUT_MODES) {
        byId(cmds, `layout.mode.${mode}`).run(ctxWith(['a'], 'a'));
      }
      expect(d.setLayoutMode.mock.calls.map((c) => c[0])).toEqual([...LAYOUT_MODES]);
      expect(d.cycleLayoutMode).not.toHaveBeenCalled();
    });

    it('the CYCLE is the one that gets a binding, and it needs no session', () => {
      const d = deps();
      const c = byId(buildCommands(d), 'layout.cycleMode');
      expect(c.binding).toBe('Mod+Shift+L');
      expect(c.enabled?.(ctxWith([]))).not.toBe(false);
      c.run(ctxWith([]));
      expect(d.cycleLayoutMode).toHaveBeenCalled();
    });

    it('maximize has a keyboard equal to the double-click, on the ACTIVE card', () => {
      // §5.8: "double-click a session header (or one command)" — the invariant
      // is that hiding chrome never removes capability, and a mouse gesture
      // with no keyboard route would remove it outright
      const d = deps();
      const c = byId(buildCommands(d), 'session.maximize');
      expect(c.binding).toBe('Mod+Shift+M');
      c.run(ctxWith(['a', 'b'], 'b'));
      expect(d.toggleMaximize).toHaveBeenCalledWith('b');
    });

    it('maximize is disabled — with a reason — when nothing is focused', () => {
      const c = byId(buildCommands(deps()), 'session.maximize');
      expect(c.enabled?.(ctxWith(['a'], null))).toBe(false);
      expect(c.disabledReasonKey).toBeTruthy();
    });

    it('no layout command ever fires while the user is typing', () => {
      const cmds = buildCommands(deps()).filter(
        (c) => c.id.startsWith('layout.') || c.id === 'session.maximize'
      );
      // the modes, their cycle, maximize; and (#1147) the five arrangements
      // and "make them even"
      expect(cmds.length).toBe(LAYOUT_MODES.length + 2 + 5 + 1);
      for (const c of cmds) expect(c.scope, c.id).toBe('app');
    });
  });

// ── §5.15's DISPATCH ENTRIES (P2-E13-03, #948) ───────────────────────────────
//
// §5.15 writes the gesture as "Dispatch → <template>", so the palette gets one
// entry per template rather than one entry that then asks — E9-06's rule that a
// palette entry has to say what pressing Enter will do.
describe('handing a session’s context to another, from the palette (#851)', () => {
  it('opens the chip’s own picker on the FOCUSED session', () => {
    const d = deps();
    const cmd = byId(buildCommands(d), 'session.handContext');
    expect(cmd.enabled?.(ctxWith(['a', 'b'], 'b'))).toBe(true);
    cmd.run(ctxWith(['a', 'b'], 'b'));
    expect(d.handContext).toHaveBeenCalledWith('b');
  });

  it('is greyed, with a reason, when there is nothing to hand or no one to hand it to', () => {
    const d = deps();
    const cmd = byId(buildCommands(d), 'session.handContext');
    // no session focused
    expect(cmd.enabled?.(ctxWith(['a', 'b']))).toBe(false);
    // focused, but not running (a package is resolved by LIVE id) or nobody to
    // hand it to — the dep answers both, since the context carries no liveness
    (d.canHandContext as ReturnType<typeof vi.fn>).mockReturnValue(false);
    expect(cmd.enabled?.(ctxWith(['a', 'b'], 'a'))).toBe(false);
    expect(d.canHandContext).toHaveBeenCalledWith('a');
    expect(cmd.disabledReasonKey).toBe('commands.disabled.noHandoff');
    expect(en.commands.disabled.noHandoff).toBeTruthy();
  });

  it('is an unbound Session command, filed and worded for the palette', () => {
    const cmd = byId(buildCommands(deps()), 'session.handContext');
    expect(cmd.binding).toBeUndefined();
    expect(cmd.scope).toBe('app');
    expect(cmd.categoryKey).toBe('commands.category.session');
    expect(en.commands.handContext).toBe("Hand this session's context to…");
  });
});

describe('dispatch entries (P2-E13-03)', () => {
  const withTemplates = (): ReturnType<typeof deps> => {
    const d = deps();
    d.dispatchTemplates = [
      { id: 'builtin:code-reviewer', name: 'Code Reviewer' },
      { id: 'mine-1', name: 'Security review' },
    ];
    return d;
  };

  it('offers ONE ENTRY PER TEMPLATE, named after the template', () => {
    const cmds = buildCommands(withTemplates());
    expect(byId(cmds, 'session.dispatch.builtin:code-reviewer').titleParams).toEqual({
      name: 'Code Reviewer',
    });
    expect(byId(cmds, 'session.dispatch.mine-1').titleParams).toEqual({
      name: 'Security review',
    });
  });

  it('⚠️ INTERPOLATES THE NAME rather than translating it', () => {
    // #946 is explicit that a template's name is "DATA that happens to be words, an
    // identity a user can replace by copying". A `titleKey` built from the name
    // would be a catalogue lookup that misses, and the palette would show the id.
    const cmd = byId(buildCommands(withTemplates()), 'session.dispatch.mine-1');
    expect(cmd.titleKey).toBe('commands.dispatch');
    expect(cmd.titleParams?.name).toBe('Security review');
  });

  it('⚠️ CARRIES NO BINDING — a dispatch is deliberate, not a chord', () => {
    // `session.closeAll`'s reason stated the other way round: that one is unbound
    // because nobody should close every session by mistyping a chord, and this one
    // because a dispatch spends a subscription turn and starts a session nobody is
    // watching.
    for (const c of buildCommands(withTemplates())) {
      if (c.id.startsWith('session.dispatch.')) expect(c.binding, c.id).toBeUndefined();
    }
  });

  it('is disabled with a reason when no card is active, like every card command', () => {
    const cmd = byId(buildCommands(withTemplates()), 'session.dispatch.mine-1');
    expect(cmd.enabled?.(ctxWith(['a'], 'a'))).toBe(true);
    expect(cmd.enabled?.(ctxWith(['a'], null))).toBe(false);
    expect(cmd.disabledReasonKey).toBe('commands.disabled.noActiveSession');
  });

  it('is not listed for a PM session, and its command is off there (issue 2259)', () => {
    const d = withTemplates();
    d.isPm = (id) => id === 'pm';
    const commands = buildCommands(d);
    expect(byId(commands, 'session.dispatch.mine-1').enabled?.(ctxWith(['a', 'pm'], 'pm'))).toBe(false);
    const listed = (active: string): string[] =>
      paletteRows({ commands, ctx: ctxWith(['a', 'pm'], active), translate: (k) => k, focusCard: () => {} })
        .map((r) => r.id)
        .filter((id) => id.startsWith('session.dispatch.'));
    expect(listed('pm')).toEqual([]);
    expect(listed('a')).toEqual(['session.dispatch.builtin:code-reviewer', 'session.dispatch.mine-1']);
  });

  it('opens the dialog with that role preselected — it does not dispatch', () => {
    // The command's whole job is to name a target. The task line and the policy
    // refusals live in the dialog, which is why there is one.
    const d = withTemplates();
    byId(buildCommands(d), 'session.dispatch.mine-1').run(ctxWith(['a'], 'a'));
    expect(d.dispatchFrom).toHaveBeenCalledWith('mine-1');
  });

  it('contributes NOTHING when there are no templates', () => {
    // Not an empty entry, not a placeholder: a palette row that cannot name a
    // target has nothing to say. (Unreachable in the app — the three built-ins are
    // code — but the list arrives over IPC and starts empty for one frame.)
    const cmds = buildCommands(deps());
    expect(cmds.filter((c) => c.id.startsWith('session.dispatch.'))).toEqual([]);
  });

  it('is scoped `app`, so it never fires while the user is typing', () => {
    for (const c of buildCommands(withTemplates())) {
      if (c.id.startsWith('session.dispatch.')) expect(c.scope, c.id).toBe('app');
    }
  });
});
});

describe('a chord pressed in a popped-out session’s window (#1214)', () => {
  // The owner clicked a session in its own window, pressed the pin chord and
  // was told "No session is focused". `activeCardId` is null there by design
  // (a command typed in the main window must not act on a card in another);
  // `popoutCardId` is the session in the window the key was pressed in.
  const inPopout = (cardId: string): CommandContext => ({ ...ctxWith(['a', 'b']), popoutCardId: cardId });

  it('pin, close, find and reorder act on THAT session, and say they stay in its window', () => {
    const d = deps();
    const cmds = buildCommands(d);
    for (const id of ['session.pin', 'session.close', 'find.open', 'session.reorder.up', 'session.reorder.down']) {
      expect(byId(cmds, id).enabled?.(inPopout('b')), id).toBe(true);
      expect(byId(cmds, id).actsInPopout, id).toBe(true);
    }
    byId(cmds, 'session.pin').run(inPopout('b'));
    expect(d.togglePin).toHaveBeenCalledWith('b');
    byId(cmds, 'session.close').run(inPopout('b'));
    // ...and says the question belongs in that window, which is where the user is
    expect(d.closeCard).toHaveBeenCalledWith('b', true);
    byId(cmds, 'find.open').run(inPopout('b'));
    expect(d.openFind).toHaveBeenCalledWith('b');
    byId(cmds, 'session.reorder.down').run(inPopout('b'));
    expect(d.reorderSession).toHaveBeenCalledWith('b', 'down');
  });

  it('the pop-out chord brings it HOME from there, and that is the main window’s to show', () => {
    const d = deps();
    const cmd = byId(buildCommands(d), 'session.popOut');
    expect(cmd.enabled?.(inPopout('b'))).toBe(true);
    cmd.run(inPopout('b'));
    expect(d.popOutCard).toHaveBeenCalledWith('b');
    // the card lands in the main window, so that window comes forward
    expect(cmd.actsInPopout).toBeUndefined();
  });

  it('the popped-out session wins over whatever the main window has focused', () => {
    const d = deps();
    byId(buildCommands(d), 'session.pin').run({ ...ctxWith(['a', 'b'], 'a'), popoutCardId: 'b' });
    expect(d.togglePin).toHaveBeenCalledWith('b');
  });

  it('⚠️ what ARRANGES THE MAIN WINDOW is still refused there, and SAYS that is why', () => {
    // the ladder and maximise act on a card's place in the main window's
    // grid; a card in a window of its own has none
    const d = deps();
    const cmds = buildCommands(d);
    const arranging = [
      'session.collapse',
      'session.expand',
      'session.hide',
      'session.ladder.down',
      'session.ladder.up',
      'session.maximize',
      'session.tabbed',
    ];
    for (const id of arranging) {
      const cmd = byId(cmds, id);
      expect(cmd.enabled?.(inPopout('b')), id).toBe(false);
      expect(cmd.actsInPopout, id).toBeUndefined();
    }
    // BOTH LISTS ARE EXACT, so a new member of either is a decision somebody
    // made here and not a flag copied along with a command
    expect(cmds.filter((c) => c.arrangesMainWindow).map((c) => c.id).sort()).toEqual(arranging);
    expect(cmds.filter((c) => c.actsInPopout).map((c) => c.id).sort()).toEqual([
      'find.open',
      'session.close',
      // #1608: the folder of the session whose window it was pressed in
      'session.openInEditor',
      'session.pin',
      'session.reorder.down',
      'session.reorder.up',
      // #1663: the conversation text size changes in the window it was pressed in
      'view.conversationText.bigger',
      'view.conversationText.reset',
      'view.conversationText.smaller',
    ]);
    byId(cmds, 'session.ladder.down').run(inPopout('b'));
    expect(d.stepLadder).not.toHaveBeenCalled();
  });

  it('in the main window nothing changed: no popout, the active card', () => {
    const d = deps();
    const cmds = buildCommands(d);
    expect(byId(cmds, 'session.pin').enabled?.(ctxWith(['a']))).toBe(false);
    byId(cmds, 'session.pin').run(ctxWith(['a'], 'a'));
    expect(d.togglePin).toHaveBeenCalledWith('a');
  });
});

describe('the document outline, from the command palette (#1017)', () => {
  it('flips the outline, and takes no card: the preference is every viewer’s', () => {
    const d = deps();
    const cmd = byId(buildCommands(d), 'view.documentOutline');
    cmd.run({ ...ctxWith([]), documentOutlineOffered: true });
    expect(d.toggleDocumentOutline).toHaveBeenCalledOnce();
    // palette-only, like the diff layout toggle it sits beside
    expect(cmd.binding).toBeUndefined();
  });

  it('is greyed by the chip’s own rule: no open document has an outline to hide', () => {
    const cmd = byId(buildCommands(deps()), 'view.documentOutline');
    expect(cmd.enabled?.({ ...ctxWith(['a'], 'a'), documentOutlineOffered: false })).toBe(false);
    expect(cmd.enabled?.(ctxWith(['a'], 'a'))).toBe(false);
    expect(cmd.enabled?.({ ...ctxWith([]), documentOutlineOffered: true })).toBe(true);
    expect(cmd.disabledReasonKey).toBe('commands.disabled.noOutline');
  });
});

describe('the document Readable width, from the command palette (#1408)', () => {
  it('flips the measure, takes no card, and has no binding', () => {
    const d = deps();
    const cmd = byId(buildCommands(d), 'view.documentMeasure');
    cmd.run({ ...ctxWith([]), documentMeasureOffered: true });
    expect(d.toggleDocumentMeasure).toHaveBeenCalledOnce();
    expect(cmd.binding).toBeUndefined();
    expect(cmd.categoryKey).toBe(byId(buildCommands(d), 'view.documentOutline').categoryKey);
  });

  it('is greyed by the chip’s own rule: no open document shows rendered prose', () => {
    const cmd = byId(buildCommands(deps()), 'view.documentMeasure');
    expect(cmd.enabled?.({ ...ctxWith(['a'], 'a'), documentMeasureOffered: false })).toBe(false);
    expect(cmd.enabled?.(ctxWith(['a'], 'a'))).toBe(false);
    expect(cmd.enabled?.({ ...ctxWith([]), documentMeasureOffered: true })).toBe(true);
    expect(cmd.disabledReasonKey).toBe('commands.disabled.noReadableWidth');
  });
});
