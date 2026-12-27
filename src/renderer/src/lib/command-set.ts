// The seed command set (P2-E9-01). Kept apart from the registry mechanics in
// commands.ts: this file knows WHAT the app can do, that one knows how keys
// reach a command. E9-02's palette renders whatever this returns; later items
// (attention queue, layout modes, maximize) add to it rather than binding keys
// of their own.
//
// Every seed command is scope 'app': none of them fire while the user is typing
// in the composer, renaming a session, or working in a terminal.
import { Command, CommandContext } from './commands';
import { editorAvailable, openFolderInEditor } from './editor';
import { PanelId } from '../extensibility/contributions';
import { EXPLORER_VIEW, type ActivityViewId } from './activity-bar';
import type { Ladder } from './presentation';
import { FOCUS_POLICY_ORDER, FocusPolicy } from './focus-policy';
import { LAYOUT_MODES, LayoutMode } from './layout-mode';
import { LAYOUT_PRESETS, LayoutPreset } from './layout-presets';
import type { SettingsSection } from './settings-sections';
import {
  CONVERSATION_TEXT_BINDINGS,
  canChangeConversationText,
  getConversationTextSize,
  stepConversationTextSize,
} from './conversation-text-size';

export interface CommandDeps {
  /** focus the session card with this card id */
  focusCard: (cardId: string) => void;
  /** pick a folder and open a new session in it */
  newSession: () => void;
  /**
   * Open a git repo as a project (E42, #1637). Optional: a host without
   * projects simply has no such command. No key: Mod+Shift+O is taken, and
   * opening a project is rare enough for the palette.
   */
  openProject?: () => void;
  /**
   * A new worktree in a project (E42 step 2, #1506): the new-worktree dialog
   * for the project clicked or worked in last (`lib/clicked-place`, issue 2237),
   * asking when that is none of several; with no project, the Open project
   * dialog. Mod+Shift+N, the "new" chord with a Shift.
   */
  newWorktree?: () => void;
  /** close a card (asks for confirmation — it forgets the record) */
  /**
   * `fromItsOwnWindow`: the chord was pressed IN the popped-out window this
   * card is in (#1214), so that is the window the "close it?" question
   * belongs in. Absent, the question is asked in the main window, where
   * every other way of closing a session is.
   */
  closeCard: (cardId: string, fromItsOwnWindow?: boolean) => void;
  /** close every session at once, except the pinned ones (E9-09 bulk-close) */
  closeAllCards: () => void;
  /** pin or unpin a session — §5.8's protection contract (E9-09) */
  togglePin: (cardId: string) => void;
  /** move a session a step up or down among the plain sessions (#559). Answers
   *  whether it actually moved, so a no-op at the end of the list stays silent */
  reorderSession: (cardId: string, dir: 'up' | 'down') => boolean;
  /** switch a card's view tab; the same view twice returns to the Session view */
  toggleCardView: (cardId: string, view: PanelId) => void;
  /** pop a card out to its own window, or dock it back in */
  popOutCard: (cardId: string) => void;
  /** take a card out of the workspace, keeping the session running (§5.8) */
  hideCard: (cardId: string) => void;
  /** put a card on a named rung of §5.8's presentation ladder (E9-05) */
  setLadder: (cardId: string, rung: Ladder) => void;
  /** step a card one rung down (collapse) or up (expand) — E9-05 */
  stepLadder: (cardId: string, dir: 'down' | 'up') => void;
  /** what a session that finishes or needs you may do to the screen (E9-10) */
  setGlobalFocusPolicy: (policy: FocusPolicy) => void;
  /** override the focus policy for ONE session; `undefined` follows the default */
  setSessionFocusPolicy: (cardId: string, policy: FocusPolicy | undefined) => void;
  /** put the whole workspace in a named layout mode (E9-07) */
  setLayoutMode: (mode: LayoutMode) => void;
  /** next layout mode in the cycle — the one binding (E9-07) */
  cycleLayoutMode: () => void;
  /** blow one session up to fill the workspace, or put the prior layout back */
  toggleMaximize: (cardId: string) => void;
  /** rearrange what is open into a named shape (#1147) */
  applyLayoutPreset: (preset: LayoutPreset) => void;
  /** make every split even without moving anything (#1147) */
  equalizeLayout: () => void;
  /** show/hide the sessions rail */
  toggleRail: () => void;
  /** show an activity-bar view, or collapse the column if it is showing (E43) */
  toggleActivityView: (id: ActivityViewId) => void;
  /** open or shut the events drawer (P2-E14-01, Shape B) */
  toggleEventsDrawer: () => void;
  /** open the command palette (E9-02) */
  openPalette: () => void;
  /** open the find bar on a card (E17-02, §5.31) */
  /** open the find bar on a card — or, since #533, on a `doc-` viewer panel */
  openFind: (targetId: string) => void;
  /** save the file being edited in this panel (E43 step 5). Absent: nothing can be edited */
  saveFile?: (panelId: string) => void;
  canSaveFile?: (panelId: string) => boolean;
  /** wrap the tab strip onto more rows, or keep it to one (#84) */
  toggleTabRows: () => void;
  /** show a diff in two columns or one — every Changes tab at once (#532) */
  toggleDiffLayout: () => void;
  /** flip the document viewer's outline, for every open viewer (#1017) */
  toggleDocumentOutline: () => void;
  /** flip the document viewer's Readable width, for every open viewer (#1408) */
  toggleDocumentMeasure: () => void;
  /** jump to the next session waiting on a human (E9-03 attention queue) */
  jumpToNextAttention: () => void;
  /** show the build identity — version, commit, branch, build age (E15-15) */
  openAbout: () => void;
  /** ask the release host whether there is a newer build (E19-03) */
  checkForUpdates: () => void;
  /** pick a file and open it in a §5.30 document viewer (E16-02) */
  openFile: () => void;
  /**
   * The file finder (issue 2093), on the folder of the session in the popped-out
   * window it was asked from, or else of the session focused last. The palette
   * and the keyboard both ask `can` first, so the two cannot disagree.
   */
  canGoToFile: (popoutCardId: string | null) => boolean;
  goToFile: (popoutCardId: string | null) => void;
  /** The Search view, on its box (issue 2094): for that window's session, or the focused one's */
  searchFiles: (popoutCardId: string | null, page?: Document) => void;
  /** Help ▸ User manual — opens the bundled manual in the document viewer */
  userManual: () => void;
  /** Help ▸ What the Update Changed (issue 2260): there is one only where the upgrade changed something */
  canShowWhatChanged: () => boolean;
  whatChanged: () => void;
  /** Help ▸ Report a problem… — opens the report dialog (#815) */
  reportProblem: () => void;
  /** Help ▸ Feature request… — opens the feature-request dialog (#1008) */
  featureRequest: () => void;
  /** E21's on-screen reading: p50/p95 per interaction plus long tasks (#923) */
  showPerfSummary: () => void;
  /** close every docked §5.30 viewer at once, sparing popped-out ones (#543) */
  closeAllDocuments: () => void;
  /**
   * Open Settings (#885), optionally scrolled to one section.
   *
   * ONE dep for four commands. Push, quiet hours and task label size each had
   * their own dialog and their own opener until this item; they are sections
   * now, and the commands that named them are aliases that land on the right
   * part of the same screen — so `Ctrl+Shift+P` → *quiet hours* still works for
   * anyone whose fingers already know it.
   */
  openSettings: (section?: SettingsSection | null) => void;
  /** the MCP servers the ACTIVE session can see (§5.17, #632) — also where a
   *  typed `/mcp` lands, since its CLI picker has no terminal in Direct mode */
  openMcpManager: () => void;
  /**
   * §5.15's dispatch targets, for the one-entry-per-template rule (P2-E13-03).
   *
   * DATA, not a function, and the only data field on this interface — because the
   * command LIST itself depends on it: §5.15 asks for "Dispatch → <template>" in
   * the palette, which means one entry per template rather than one entry that
   * then asks. A palette entry has to say what pressing Enter will do (the
   * rule for why the focus-policy commands are named targets and not a cycle).
   *
   * Only the id and the name, because that is all a title needs. Whether a
   * template can actually run is asked FRESH when the dialog opens — a refusal
   * depends on the fork setting, which the user can change while the palette is
   * closed, and `DispatchGates.forkEnabled` warns that a cached `true` is the real
   * failure mode. So these entries are never greyed out for policy: they open the
   * dialog, and the dialog is where a refusal is read.
   *
   * ⚠️ A TEMPLATE ADDED BY HAND-EDITING `workspace.json` GETS NO PALETTE ENTRY
   * UNTIL RELAUNCH, because App reads this list once. That is the whole cost of
   * not polling, it is invisible to anyone who has not edited that file by hand,
   * and the ⋯ menu's `Dispatch…` row — which reads the list every time it opens —
   * reaches the new template immediately.
   */
  dispatchTemplates: ReadonlyArray<{ id: string; name: string }>;
  /** a PM session is not dispatched from: it is handed work (issue 2259) */
  isPm: (cardId: string | null) => boolean;
  /** open the dispatch dialog on the ACTIVE session, with this role preselected */
  dispatchFrom: (templateId: string) => void;
  /**
   * §5.5's hand-off, from the keyboard (#851): open the "Hand this session's
   * context to…" picker on this card — the same picker its context chip opens.
   */
  handContext: (cardId: string) => void;
  /**
   * Can this card START a hand-off right now: it has a live session (a package
   * is resolved by LIVE id, which is why the chip only exists on a live card)
   * and there is another session to receive it. Asked at palette-open time.
   */
  canHandContext: (cardId: string) => boolean;
}

const CATEGORY_SESSION = 'commands.category.session';
const CATEGORY_VIEW = 'commands.category.view';
const CATEGORY_ATTENTION = 'commands.category.attention';
const CATEGORY_HELP = 'commands.category.help';

/** the sessions the counting keys count: the showing project's (issue 2252) */
const counted = (ctx: CommandContext): CommandContext['sessions'] => ctx.showing ?? ctx.sessions;

/** index of the focused card among them, or -1 */
function activeIndex(ctx: CommandContext): number {
  return ctx.activeCardId ? counted(ctx).findIndex((s) => s.id === ctx.activeCardId) : -1;
}

export function buildCommands(deps: CommandDeps): Command[] {
  const hasActive = (ctx: CommandContext): boolean => ctx.activeCardId !== null;
  // THE SESSION YOU ARE IN, including one in a window of its own (#1214). For
  // the few commands that mean the same thing on a popped-out card as on a
  // docked one; each of them is also marked `actsInPopout`.
  const here = (ctx: CommandContext): string | null => ctx.popoutCardId ?? ctx.activeCardId;
  const hasHere = (ctx: CommandContext): boolean => here(ctx) !== null;

  // Ctrl+1..9 — the Nth session in RAIL order (lib/list-order railOrder), so the
  // keyboard and the eye always agree
  const jumps: Command[] = Array.from({ length: 9 }, (_, i) => ({
    id: `session.jump.${i + 1}`,
    titleKey: 'commands.jumpTo',
    titleParams: { n: i + 1 },
    categoryKey: CATEGORY_SESSION,
    binding: `Mod+${i + 1}`,
    scope: 'app' as const,
    enabled: (ctx: CommandContext) => counted(ctx).length > i,
    disabledReasonKey: 'commands.disabled.noSuchSession',
    run: (ctx: CommandContext) => {
      const s = counted(ctx)[i];
      if (s) deps.focusCard(s.id);
    },
  }));

  const step = (delta: number) => (ctx: CommandContext) => {
    const sessions = counted(ctx);
    if (sessions.length === 0) return;
    const i = activeIndex(ctx);
    // no focused card: enter the list at either end rather than doing nothing
    const next = i < 0 ? (delta > 0 ? 0 : sessions.length - 1) : i + delta;
    const wrapped = (next + sessions.length) % sessions.length;
    deps.focusCard(sessions[wrapped].id);
  };

  return [
    {
      // The one command that may fire while you're typing (E9-02): the palette
      // is the fail-open path to everything else, and Ctrl+Shift+P is not a
      // text-editing key. No KEYDOWN from a terminal ever runs it — that rule
      // doesn't bend for anyone — but the chord itself does work from there,
      // because the browser process claims it before the page sees it at all
      // (#90, shared/terminal-accelerators.ts).
      id: 'palette.open',
      titleKey: 'commands.openPalette',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+Shift+P',
      scope: 'typing-ok',
      run: () => deps.openPalette(),
    },
    {
      // Ctrl+F over the FOCUSED session (§5.31).
      //
      // THE SECOND 'typing-ok' COMMAND, and the first since E9-02 — a
      // deliberate amendment to "the palette is the only one", made for the
      // same reason the palette got the exemption. The rule's actual content
      // is *never steal a keystroke a text surface should get*, and `Mod+F` is
      // not a text-editing key on any platform we ship: it is Ctrl+F on
      // Windows and Linux, where a textarea does nothing with it, and Cmd+F on
      // macOS (Ctrl+F is the emacs forward-char there, and we do not bind it).
      // Without this, the headline gesture of §5.31 would silently do nothing
      // from the composer — which is where the caret sits for most of a
      // session, and therefore where "two hours in, you know it printed that
      // path" is actually typed.
      //
      // The TERMINAL is untouched by this: `dispatch` refuses every scope
      // inside an xterm, and that rule does not bend. So Ctrl+F pressed in a
      // focused terminal still does not reach us — and E17-03, which shipped
      // the Terminal's find provider, DECIDED NOT to claim it in
      // `shared/terminal-accelerators` either: that file's growth rule lists
      // Ctrl+F among the keys a line editor owns, and the shipped claude binary
      // binds it to `scroll:fullPageDown`. The reasoning is written out at the
      // bottom of `extensibility/find-providers.ts`; the route from inside a
      // terminal is Ctrl+Shift+P → "Find in session", and the terminal's
      // scrollback is searched by Ctrl+F pressed anywhere else on the card.
      //
      // SURFACE-scoped, not card-scoped (#533). Every other command in this
      // file acts on a session, so "the focused card, or nothing" is the whole
      // of its context; find acts on whatever is being READ, and since §5.30 a
      // document viewer is one of those — its own dockview panel, with no
      // session behind it and no card id to answer with. So this takes either,
      // and is disabled only when neither is focused rather than silently
      // opening a bar over nothing.
      //
      // THE DOCUMENT WINS when both are live, and that is not arbitrary: the
      // only way both are is that the user is typing in a popped-out VIEWER
      // window while a card is active back in the grid (`activeDocumentId`
      // asks the focused window first). The document is the thing in front of
      // them; opening the bar on the card would put it in a window they are not
      // looking at — which is the bug in mirror image.
      id: 'find.open',
      titleKey: 'commands.openFind',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+F',
      scope: 'typing-ok',
      //
      // A `gitdiff-` DIFF PANEL is the third target (#1054), for the document's
      // reason and with the document's precedence over a card: it is its own
      // dockview panel, in either window, and the thing being read. It can
      // never be live together with a document — one panel is active, and a
      // popout window shows one.
      enabled: (ctx: CommandContext) =>
        hasHere(ctx) || !!ctx.activeDocumentId || !!ctx.activeDiffPanelId,
      disabledReasonKey: 'commands.disabled.noFindTarget',
      // a popped-out session's bar opens over it, in its own window (#1214)
      actsInPopout: true,
      run: (ctx: CommandContext) => {
        const target = ctx.activeDocumentId ?? ctx.activeDiffPanelId ?? here(ctx);
        if (target) deps.openFind(target);
      },
    },
    ...(deps.saveFile
      ? [
          {
            // the editor in front, in whichever window it is (E43 step 5)
            id: 'file.save',
            titleKey: 'commands.saveFile',
            categoryKey: CATEGORY_VIEW,
            binding: 'Mod+S',
            scope: 'typing-ok' as const,
            enabled: (ctx: CommandContext) =>
              !!ctx.activeDocumentId && deps.canSaveFile?.(ctx.activeDocumentId) === true,
            disabledReasonKey: 'commands.disabled.noFileToSave',
            run: (ctx: CommandContext) => {
              if (ctx.activeDocumentId) deps.saveFile?.(ctx.activeDocumentId);
            },
          },
        ]
      : []),
    {
      // Inbox-zero for agents (§5.8): with 7–8 sessions this, not the grid, is
      // the primary workflow — so it sits directly under the palette.
      //
      // Scope 'app', deliberately: Ctrl+Space is a REAL keystroke in a terminal
      // (NUL — emacs set-mark, and some CLIs' completion), and the hard rule
      // says the terminal owns every key it can see.
      //
      // That used to mean the queue was mouse-only from a terminal. #90 fixed
      // it WITHOUT touching this scope: Ctrl+Space is one of the two chords the
      // browser process claims in before-input-event, so from a terminal the
      // keystroke never reaches the page — and the command arrives here by id
      // instead. The scope below still governs every other route to it, which
      // is why it must stay 'app': the composer keeps its keys.
      //
      // macOS caveat: 'Mod' is Cmd there, and Cmd+Space is Spotlight — the OS
      // will usually win, so the hotkey quietly won't fire. It fails open (the
      // palette still lists it, §5.8's hiding-chrome-never-removes-capability
      // invariant) and Dan is on Windows; a per-platform accelerator override
      // is the fix if a Mac user ever turns up.
      id: 'attention.next',
      titleKey: 'commands.jumpAttention',
      categoryKey: CATEGORY_ATTENTION,
      binding: 'Mod+Space',
      scope: 'app',
      enabled: (ctx) => ctx.attentionCount > 0,
      disabledReasonKey: 'commands.disabled.emptyQueue',
      run: () => deps.jumpToNextAttention(),
    },
    {
      // Settings (#885) — the one place every set-it-once preference lives.
      //
      // BOUND, unlike the three dialogs it absorbed. Those were each a gesture
      // you make once and forget; this is a surface people open repeatedly
      // while they are learning what the app can do, and `Mod+,` is what every
      // other desktop app on the machine has trained them to press. Under VIEW
      // rather than Help, beside the other commands that change what you are
      // looking at.
      //
      // A session terminal keeps the key — the hard rule is that the CLI owns
      // every key it can see, and no scope overrides a terminal target. From a
      // terminal, Settings is reached through the palette or File ▸ Settings….
      //
      // `typing-ok` since #908, for `view.openFile`'s reason: the File menu's
      // click rides this command, a menu click is not typing, and gated on
      // focus it did nothing with the composer focused. Ctrl+, has no meaning
      // in our text fields, so the chord firing there takes nothing away.
      id: 'view.settings',
      titleKey: 'commands.settings',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+,',
      scope: 'typing-ok',
      run: () => deps.openSettings(null),
    },
    {
      // ── the three aliases ────────────────────────────────────────────────
      //
      // Phone push, quiet hours and task label size are SECTIONS of Settings
      // now, not dialogs. Their commands keep their ids, their titles and their
      // categories, and open Settings at the right part of it.
      //
      // WHY KEEP THEM AT ALL, rather than letting one `Settings…` entry stand
      // for everything. Two reasons, and neither is nostalgia: a palette is
      // searched by typing what you want, and someone who types "quiet" must
      // not get an empty list because the answer is now filed under a word they
      // did not think of; and the muscle memory is real — these have been the
      // way in for six weeks.
      //
      // Filed under Attention rather than Help because that is the question it
      // answers: "how does a session reach me?"
      id: 'attention.pushSetup',
      titleKey: 'commands.pushSetup',
      categoryKey: CATEGORY_ATTENTION,
      scope: 'app',
      run: () => deps.openSettings('attention'),
    },
    {
      id: 'attention.quietHours',
      titleKey: 'commands.quietHours',
      categoryKey: CATEGORY_ATTENTION,
      scope: 'app',
      run: () => deps.openSettings('attention'),
    },
    {
      // Under VIEW, not Attention: it changes how much of the rail and the card
      // headers a label may occupy, which is the same question `toggleTabRows`
      // answers.
      id: 'view.taskLabelSize',
      titleKey: 'commands.taskLabelSize',
      categoryKey: CATEGORY_VIEW,
      scope: 'app',
      run: () => deps.openSettings('appearance'),
    },
    // The conversation text size (#1663), apart from window zoom. The chords
    // are window zoom's three keys WITH Alt (`CONVERSATION_TEXT_BINDINGS` says
    // why they cannot collide). `app` scope like every chord here: AltGr is
    // Ctrl+Alt on Windows, and AltGr+0 TYPES `}` (German) or `@` (French) — in
    // a text box that keystroke is the user's. At a bound the command is
    // disabled with a reason, so the chord says why rather than doing nothing.
    // `actsInPopout`: pressed in a popped-out window it changes the size there
    // too, and the main window has no reason to come forward.
    ...(
      [
        ['bigger', 'conversationTextBigger', 'conversationTextBiggest'],
        ['smaller', 'conversationTextSmaller', 'conversationTextSmallest'],
        ['reset', 'conversationTextReset', 'conversationTextDefault'],
      ] as const
    ).map(
      ([action, title, reason]): Command => ({
        id: `view.conversationText.${action}`,
        titleKey: `commands.${title}`,
        categoryKey: CATEGORY_VIEW,
        binding: CONVERSATION_TEXT_BINDINGS[action],
        scope: 'app',
        enabled: () => canChangeConversationText(getConversationTextSize(), action),
        disabledReasonKey: `commands.disabled.${reason}`,
        actsInPopout: true,
        run: () => {
          stepConversationTextSize(action);
        },
      })
    ),
    {
      // Settings ▸ Sessions ▸ New sessions start in (#1804). Found by typing
      // "new sessions start in" (or "mode"); it is the first thing on the
      // Sessions tab, so the tab's top is the setting. Under SESSION: it is
      // about how a session begins.
      id: 'session.newSessionMode',
      titleKey: 'commands.newSessionMode',
      categoryKey: CATEGORY_SESSION,
      scope: 'app',
      run: () => deps.openSettings('sessions'),
    },
    {
      // Settings ▸ PM sessions (issue 2143), found by typing "pm" or "worker"
      id: 'session.pmSettings',
      titleKey: 'commands.pmSettings',
      categoryKey: CATEGORY_SESSION,
      scope: 'app',
      run: () => deps.openSettings('pm'),
    },
    {
      // The MCP Manager (§5.17, #632). Under SESSION and not Attention: it
      // answers "what can THIS session do", which is the Capability
      // Inspector's question (§5.19) rather than "how does a session reach me".
      //
      // Palette-only and unbound, for the reason quiet hours is: the title
      // bar's chip row is not growing, and a pane you open when something looks
      // wrong does not earn a chord. `/mcp` typed in the composer is the other
      // door and the one most people will find — that is #633's dead-end
      // closed for the one command that had somewhere to land.
      id: 'session.mcpServers',
      titleKey: 'commands.mcpServers',
      categoryKey: CATEGORY_SESSION,
      scope: 'app',
      run: () => deps.openMcpManager(),
    },
    ...jumps,
    {
      id: 'session.next',
      titleKey: 'commands.nextSession',
      categoryKey: CATEGORY_SESSION,
      binding: 'Mod+PageDown',
      scope: 'app',
      enabled: (ctx) => counted(ctx).length > 0,
      disabledReasonKey: 'commands.disabled.noSessions',
      run: step(1),
    },
    {
      id: 'session.prev',
      titleKey: 'commands.prevSession',
      categoryKey: CATEGORY_SESSION,
      binding: 'Mod+PageUp',
      scope: 'app',
      enabled: (ctx) => counted(ctx).length > 0,
      disabledReasonKey: 'commands.disabled.noSessions',
      run: step(-1),
    },
    {
      id: 'session.new',
      titleKey: 'commands.newSession',
      categoryKey: CATEGORY_SESSION,
      binding: 'Mod+N',
      scope: 'app',
      run: () => deps.newSession(),
    },
    ...(deps.openProject
      ? [
          {
            id: 'project.open',
            titleKey: 'commands.openProject',
            categoryKey: CATEGORY_SESSION,
            scope: 'app' as const,
            run: () => deps.openProject?.(),
          },
        ]
      : []),
    ...(deps.newWorktree
      ? [
          {
            id: 'project.newWorktree',
            titleKey: 'commands.newWorktree',
            categoryKey: CATEGORY_SESSION,
            binding: 'Mod+Shift+N',
            scope: 'app' as const,
            run: () => deps.newWorktree?.(),
          },
        ]
      : []),
    {
      id: 'session.close',
      titleKey: 'commands.closeSession',
      categoryKey: CATEGORY_SESSION,
      binding: 'Mod+W',
      scope: 'app',
      enabled: hasHere,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      // the confirm names the session, and it is the one in front of you (#1214)
      actsInPopout: true,
      run: (ctx) => {
        const cardId = here(ctx);
        if (cardId) deps.closeCard(cardId, ctx.popoutCardId === cardId);
      },
    },
    // ── §5.8's PINNING contract (E9-09) ───────────────────────────────────
    //
    // ONE command and one binding, not a pin/unpin pair: §5.8 says "pin/unpin
    // is ONE gesture", and a pair would also have to fight over which of them
    // owns the chord (the contribution builder dedupes by binding, so the
    // second would silently lose it). The named-targets split the ladder and
    // the policies use is for choices with three or four values; a boolean has
    // one control, exactly as `view.rail` does — and as `view.terminal` did,
    // until #873 retired it with the tab it selected.
    // #1608: no default chord. There is no way to choose one yet, so "unbound"
    // means: in the palette, and nowhere on the keyboard until there is.
    {
      id: 'session.openInEditor',
      titleKey: 'commands.openInEditor',
      categoryKey: CATEGORY_SESSION,
      scope: 'app',
      enabled: (ctx) => hasHere(ctx) && editorAvailable(),
      disabledReasonKey: 'commands.disabled.noActiveSession',
      actsInPopout: true,
      run: (ctx) => {
        const cardId = here(ctx);
        if (cardId) openFolderInEditor(cardId);
      },
    },
    {
      id: 'session.pin',
      titleKey: 'commands.togglePin',
      categoryKey: CATEGORY_SESSION,
      binding: 'Mod+Alt+P',
      scope: 'app',
      enabled: hasHere,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      // THE CHORD THE TICKET WAS FILED ON (#1214): pressed in a popped-out
      // session's window, on its tab, it was refused with "No session is
      // focused". A pin belongs to the session, wherever its card is.
      actsInPopout: true,
      run: (ctx) => {
        const cardId = here(ctx);
        if (cardId) deps.togglePin(cardId);
      },
    },
    // ── #559's MANUAL RAIL ORDER ──────────────────────────────────────────
    //
    // A PAIR here where pinning is a single toggle, and for the same reason the
    // ladder is a pair: this is a STEP, not a state, so there is no one gesture
    // that could carry both directions. The chords sit beside the ladder's
    // (Mod+Shift+Arrow moves the card through §5.8's presentation rungs;
    // Mod+Alt+Arrow moves the ROW through the list) — near neighbours because
    // they are the two things an arrow key could plausibly mean here, and
    // distinct modifiers because confusing them would collapse a card the user
    // was trying to file.
    //
    // THESE ARE THE KEYBOARD'S ONLY WAY TO REORDER A SESSION since #1168. The
    // rail's context menu carried the same two as `Move up` / `Move down`
    // until the owner chose one short session menu for both placements; the
    // drag is the mouse path, and these are the other one (§5.32: a drag is
    // never the only way). Do not remove either without putting one back.
    //
    // NOTE ON THE LIVE REGION — SETTLED BY #581, AND THE PREDICTION HELD.
    //
    // This read: §5.32's rule (b) is discharged by the MENU path, the chord is
    // the fast path rather than the accessible one, and giving it a voice "would
    // mean a second announcer outside the surface that knows what the list looks
    // like — if that ever changes, it should change for all three at once."
    //
    // It changed, and it changed for all three at once. There IS a second
    // announcer now (`lib/live-region`, mounted by `components/LiveRegion` at the
    // app root) because the rest of the sentence turned out to be the weak part:
    // a chord IS somebody's accessible path — it is the only one that does not
    // cost a menu walk — and a gesture confirmed by nothing but the eye is not
    // "fast", it is unusable. The words are in `lib/session-voice`, which reads
    // the list out of the store rather than out of a surface, and the reorder
    // sentence is the rail's own `rail.reordered` so the two paths cannot drift.
    //
    // The commands stay untouched here on purpose: the voice is wrapped around
    // the DEPS in `App`, so this file still knows what the app can do and not
    // what the app is currently doing.
    ...(['up', 'down'] as const).map((dir) => ({
      id: `session.reorder.${dir}`,
      titleKey: dir === 'up' ? 'commands.reorderUp' : 'commands.reorderDown',
      categoryKey: CATEGORY_SESSION,
      binding: dir === 'up' ? 'Mod+Alt+ArrowUp' : 'Mod+Alt+ArrowDown',
      scope: 'app' as const,
      enabled: hasHere,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      // a move in the SESSIONS LIST, and a popped-out session still has its
      // row there (#1214): pin's argument exactly
      actsInPopout: true,
      run: (ctx: CommandContext) => {
        const cardId = here(ctx);
        if (cardId) deps.reorderSession(cardId, dir);
      },
    })),
    {
      // The bulk operation pinning exists to be exempt from (§5.8). Palette-only
      // and deliberately WITHOUT a binding: closing every session at once is not
      // something anyone should be able to do by mistyping a chord, and the
      // title has to be read to be found. It confirms once, not once per card.
      id: 'session.closeAll',
      titleKey: 'commands.closeAllSessions',
      categoryKey: CATEGORY_SESSION,
      scope: 'app',
      enabled: (ctx) => ctx.sessions.length > 0,
      disabledReasonKey: 'commands.disabled.noSessions',
      run: () => deps.closeAllCards(),
    },
    // ── §5.15's DISPATCH (P2-E13-03, Trigger 1) ───────────────────────────
    //
    // ONE ENTRY PER TEMPLATE, which is §5.15's own "Dispatch → <template>", and
    // generated from the list rather than written out — so a fourth template
    // cannot ship with three of its four entries (the same reason `LAYOUT_MODES`
    // and `FOCUS_POLICY_ORDER` are mapped over rather than enumerated).
    //
    // NO BINDING, deliberately, and for `session.closeAll`'s reason stated the
    // other way round: that one is unbound because nobody should be able to close
    // every session by mistyping a chord, and this one because a dispatch SPENDS a
    // subscription turn and starts a session nobody is watching. The issue says it
    // in as many words — "a dispatch is deliberate, not a chord".
    //
    // ENABLED ON AN ACTIVE CARD ONLY, like every other card-scoped command, with
    // the same reason key. A card whose session has not started is a narrower case
    // the palette cannot see from here — `CommandContext.sessions` carries no live
    // id — and `dispatchFrom` answers it by doing nothing, which is the same shape
    // `reorderSession` uses for a move that cannot happen.
    ...deps.dispatchTemplates.map(
      (template): Command => ({
        id: `session.dispatch.${template.id}`,
        titleKey: 'commands.dispatch',
        // The template's NAME, interpolated — not a catalogue key. #946 is
        // explicit that a built-in's name is "DATA that happens to be words, an
        // identity a user can replace by copying", so a user template called
        // `Security review` reads that way in the palette and is findable by
        // typing it.
        titleParams: { name: template.name },
        categoryKey: CATEGORY_SESSION,
        scope: 'app' as const,
        offered: (ctx) => !deps.isPm(ctx.activeCardId),
        enabled: (ctx) => hasActive(ctx) && !deps.isPm(ctx.activeCardId),
        disabledReasonKey: 'commands.disabled.noActiveSession',
        run: () => deps.dispatchFrom(template.id),
      })
    ),
    // ── §5.5's CONTEXT HAND-OFF, without the drag (#851) ──────────────────
    //
    // The chip in the card header is the mouse's way to start it; this is the
    // palette's. ONE entry that opens a picker, not one entry per target as
    // Dispatch has: Dispatch's list is a handful of templates, while this one
    // is every other open session — and the palette already carries a "Go to"
    // row per session, so a second per-session set would double the list for
    // a gesture made a few times a day. The picker is the chip's own, so the two
    // routes cannot drift (§5.32's fifth rule).
    //
    // Unbound, for Dispatch's reason: it ends in another session's prompt box,
    // and that is deliberate rather than a chord. ACTIVE card only, like every
    // card-scoped command the palette runs (the palette opens in the main
    // window; a popped-out card's chip is its route).
    {
      id: 'session.handContext',
      titleKey: 'commands.handContext',
      categoryKey: CATEGORY_SESSION,
      scope: 'app',
      // the dep answers both halves — a running source, and a target the
      // picker would offer — because the palette's context carries no liveness
      enabled: (ctx) => ctx.activeCardId !== null && deps.canHandContext(ctx.activeCardId),
      disabledReasonKey: 'commands.disabled.noHandoff',
      run: (ctx) => {
        if (ctx.activeCardId) deps.handContext(ctx.activeCardId);
      },
    },
    // ── §5.8's presentation ladder (E9-05) ────────────────────────────────
    //
    // Two BINDINGS that step, and four palette entries that jump straight to a
    // rung. The pair is deliberate: stepping is the everyday gesture and gets
    // the keys, while naming a rung is the thing you do once and would rather
    // read off a list than count out in keystrokes.
    //
    // Every one of them acts on the ACTIVE card, which means a card with a
    // dockview panel — so the only rung you cannot reach from here is "up, from
    // a card that isn't in the workspace". That is not a gap: §5.8's OTHER
    // reveal triggers cover it (click the collapsed row, the lamp, the rail row
    // or the event), and the palette's own `go to session <name>` entries
    // reveal a hidden card by name. Capability is never removed, which is the
    // invariant this whole item is written against.
    {
      id: 'session.ladder.down',
      titleKey: 'commands.ladderDown',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+Shift+ArrowDown',
      scope: 'app',
      enabled: hasActive,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      arrangesMainWindow: true,
      run: (ctx) => {
        if (ctx.activeCardId) deps.stepLadder(ctx.activeCardId, 'down');
      },
    },
    {
      id: 'session.ladder.up',
      titleKey: 'commands.ladderUp',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+Shift+ArrowUp',
      scope: 'app',
      enabled: hasActive,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      arrangesMainWindow: true,
      run: (ctx) => {
        if (ctx.activeCardId) deps.stepLadder(ctx.activeCardId, 'up');
      },
    },
    {
      // The card gives its dock slot back and becomes a row in the collapsed
      // strip — still running, one click from coming straight back.
      id: 'session.collapse',
      titleKey: 'commands.collapseSession',
      categoryKey: CATEGORY_VIEW,
      scope: 'app', // palette-only: the step bindings above are the key path
      enabled: hasActive,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      arrangesMainWindow: true,
      run: (ctx) => {
        if (ctx.activeCardId) deps.setLadder(ctx.activeCardId, 'collapsed');
      },
    },
    {
      // Stacked with every other tabbed session in one group, so all of them
      // together cost one slot.
      id: 'session.tabbed',
      titleKey: 'commands.tabSession',
      categoryKey: CATEGORY_VIEW,
      scope: 'app',
      enabled: hasActive,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      arrangesMainWindow: true,
      run: (ctx) => {
        if (ctx.activeCardId) deps.setLadder(ctx.activeCardId, 'tabbed');
      },
    },
    {
      id: 'session.expand',
      titleKey: 'commands.expandSession',
      categoryKey: CATEGORY_VIEW,
      scope: 'app',
      enabled: hasActive,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      arrangesMainWindow: true,
      run: (ctx) => {
        if (ctx.activeCardId) deps.setLadder(ctx.activeCardId, 'expanded');
      },
    },
    {
      // The ladder's bottom rung. NOT a close: the session keeps running and the
      // card keeps its record, its rail row, its lamp and its events — which is
      // also why it needs no confirmation, unlike Mod+W. Clicking the session
      // anywhere brings it back to the slot it left.
      id: 'session.hide',
      titleKey: 'commands.hideSession',
      categoryKey: CATEGORY_VIEW,
      scope: 'app',
      enabled: hasActive,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      arrangesMainWindow: true,
      run: (ctx) => {
        if (ctx.activeCardId) deps.hideCard(ctx.activeCardId);
      },
    },
    // ── §5.8's layout MODES (E9-07) ───────────────────────────────────────
    //
    // Three NAMED targets plus one cycle, and the split follows E9-06's:
    // naming a mode is what belongs in a list you read, while cycling is the
    // per-minute gesture and gets the key. The cycle entry is in the palette
    // too — §5.8's invariant is that hiding chrome never removes capability,
    // and the titlebar chip is chrome — but its title spells the ORDER out, so
    // it still says what pressing Enter will do.
    //
    // Generated from LAYOUT_MODES rather than written out three times, so a
    // fourth mode cannot ship with two of its three entries.
    ...LAYOUT_MODES.map(
      (mode): Command => ({
        id: `layout.mode.${mode}`,
        titleKey: `commands.layout.${mode}`,
        categoryKey: CATEGORY_VIEW,
        scope: 'app' as const, // palette-only: the cycle below is the key path
        run: () => deps.setLayoutMode(mode),
      })
    ),
    // #1147 — the one-click arrangements and "make them even". The top bar
    // has a picture for each; these are the same six in words, so nothing
    // is in the mouse alone. Generated from LAYOUT_PRESETS for the reason
    // the modes above are: a sixth shape cannot ship with a button and no
    // command.
    ...LAYOUT_PRESETS.map(
      (preset): Command => ({
        id: `layout.preset.${preset}`,
        titleKey: `commands.layoutPreset.${preset}`,
        categoryKey: CATEGORY_VIEW,
        scope: 'app' as const,
        run: () => deps.applyLayoutPreset(preset),
      })
    ),
    {
      id: 'layout.equalize',
      titleKey: 'commands.equalizeLayout',
      categoryKey: CATEGORY_VIEW,
      scope: 'app',
      run: () => deps.equalizeLayout(),
    },
    {
      id: 'layout.cycleMode',
      titleKey: 'commands.cycleLayout',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+Shift+L',
      scope: 'app',
      run: () => deps.cycleLayoutMode(),
    },
    {
      // §5.8: "double-click a session header (or ONE COMMAND) toggles maximize".
      // This is that command — and it is the reason the double-click is allowed
      // to be a double-click at all: the gesture has a keyboard equal, so no
      // capability lives in the mouse alone.
      id: 'session.maximize',
      titleKey: 'commands.maximize',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+Shift+M',
      scope: 'app',
      enabled: hasActive,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      arrangesMainWindow: true,
      run: (ctx) => {
        if (ctx.activeCardId) deps.toggleMaximize(ctx.activeCardId);
      },
    },
    // ── §5.8's FOCUS-STEALING policy (E9-10) ──────────────────────────────
    //
    // Named targets and no cycle: a palette entry has to say what it will DO
    // before you press Enter. No binding either — this is a
    // preference you set once, and the four modes would want four of them.
    //
    // The GLOBAL entries sit in the Attention category rather than View: this
    // setting is about what an attention event is allowed to do, and it is the
    // neighbour of Ctrl+Space, not of the layout modes.
    ...FOCUS_POLICY_ORDER.map(
      (policy): Command => ({
        id: `attention.focusPolicy.${policy}`,
        titleKey: `commands.focusPolicy.${policy}`,
        categoryKey: CATEGORY_ATTENTION,
        scope: 'app' as const,
        run: () => deps.setGlobalFocusPolicy(policy),
      })
    ),
    ...FOCUS_POLICY_ORDER.map(
      (policy): Command => ({
        id: `session.focusPolicy.${policy}`,
        titleKey: `commands.sessionFocusPolicy.${policy}`,
        categoryKey: CATEGORY_ATTENTION,
        scope: 'app' as const,
        enabled: hasActive,
        disabledReasonKey: 'commands.disabled.noActiveSession',
        run: (ctx) => {
          if (ctx.activeCardId) deps.setSessionFocusPolicy(ctx.activeCardId, policy);
        },
      })
    ),
    {
      // The way BACK from an override. "Follow the default" has to be a command
      // of its own: without it the only route out of a per-session choice would
      // be picking the value the default happens to have today, which stops
      // being the default the moment the user changes it.
      id: 'session.focusPolicy.default',
      titleKey: 'commands.sessionFocusPolicy.default',
      categoryKey: CATEGORY_ATTENTION,
      scope: 'app',
      enabled: hasActive,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      run: (ctx) => {
        if (ctx.activeCardId) deps.setSessionFocusPolicy(ctx.activeCardId, undefined);
      },
    },
    {
      id: 'session.popOut',
      titleKey: 'commands.popOut',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+Shift+O',
      scope: 'app',
      enabled: hasHere,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      // THE SAME CHORD BRINGS IT HOME (#1214): pressed in a popped-out
      // session's window it docks that session back. NOT `actsInPopout`: the
      // card ends up in the main window, so that is the window to bring forward.
      run: (ctx) => {
        const cardId = here(ctx);
        if (cardId) deps.popOutCard(cardId);
      },
    },
    // `view.terminal` (Ctrl+`) was here. It toggled the card to the Terminal
    // tab, which no longer exists (#873) — a binding whose only job is to
    // select a removed panel would resolve to the Session tab and read as a
    // dead key. `toggleCardView` itself stays: `view.changes` below uses it.
    {
      id: 'view.changes',
      titleKey: 'commands.toggleChanges',
      categoryKey: CATEGORY_VIEW,
      scope: 'app', // palette-only for now — no binding to spare
      enabled: hasActive,
      disabledReasonKey: 'commands.disabled.noActiveSession',
      run: (ctx) => {
        if (ctx.activeCardId) deps.toggleCardView(ctx.activeCardId, 'diff');
      },
    },
    {
      // The activity bar's Explorer (E43), which replaced the card's Files tab
      // and `view.files` with it. The same toggle as its icon, as `view.rail`
      // is the Sessions icon's. Not gated on a session: the Explorer says so
      // itself when there is no folder to show.
      id: 'view.explorer',
      titleKey: 'commands.toggleExplorer',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+Shift+E',
      scope: 'app',
      run: () => deps.toggleActivityView(EXPLORER_VIEW),
    },
    {
      // §5.30's `Open file…`. In the VIEW category and not SESSION, because a
      // document viewer belongs to no session — it is a surface the workspace
      // holds, like the rail.
      //
      // BOUND HERE, AND DELIBERATELY NOT IN THE MENU (#569). The File menu shows
      // Ctrl+O beside this item but registers nothing: an application-menu
      // accelerator is claimed by the BROWSER process and never reaches the
      // page, and **the hosted CLI binds `ctrl+o` itself** — it is
      // `app:toggleTranscript`, and Claude Code prints "ctrl+o to see" in its
      // own compaction and stop-hook notices (read off the shipped binary, per
      // the standing rule). Claiming it up there would answer the CLI's own
      // instruction with a file dialog, which is P7 broken in one keystroke.
      //
      // Held by the registry instead, the chord goes through `dispatch`, which
      // refuses a TERMINAL target before it looks at anything else — so typing
      // Ctrl+O into a session's terminal still reaches the CLI, and every other
      // surface gets the file browser.
      //
      // `typing-ok` because this is not a chord you press by accident: an
      // editor's Ctrl+O works while the caret is in a text field, and the File
      // menu's click rides this same command — a menu click is not typing, and
      // gating it on focus made File > Open File do NOTHING with the composer
      // focused, which is the single most likely moment to reach for it.
      id: 'view.openFile',
      titleKey: 'commands.openFile',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+O',
      scope: 'typing-ok',
      run: () => deps.openFile(),
    },
    {
      // Go to file (issue 2093, §5.37). `typing-ok`: Ctrl+P does nothing in our
      // own text boxes, and the prompt box and an open file (Monaco's hidden
      // textarea) are where you are when you want it.
      //
      // A SESSION TERMINAL KEEPS THE KEY, and it is not a candidate for
      // `shared/terminal-accelerators`: that file's second rule names Ctrl+P
      // among the keys a line editor owns, and the CLI binds it. From there it
      // is Ctrl+Shift+P and this entry.
      //
      // The session history window has a Ctrl+P of its own (pin). They never
      // meet: a dialog holds back every command beneath it.
      id: 'view.goToFile',
      titleKey: 'commands.goToFile',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+P',
      scope: 'typing-ok',
      enabled: (ctx) => deps.canGoToFile(ctx.popoutCardId ?? null),
      disabledReasonKey: 'commands.disabled.noSessionFolder',
      run: (ctx) => deps.goToFile(ctx.popoutCardId ?? null),
    },
    {
      // Search across files (issue 2094, §5.37). Not the icon's toggle: the key
      // always ends with the keyboard in the box, and what was selected in it.
      //
      // `typing-ok` for `view.goToFile`'s reason. A session terminal keeps this key
      // too: nothing would be taken from the CLI, which cannot see a Ctrl+Shift+F,
      // but `shared/terminal-accelerators` is for what the palette cannot do, and it
      // can do this.
      id: 'view.search',
      titleKey: 'commands.searchFiles',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+Shift+F',
      scope: 'typing-ok',
      run: (ctx) => deps.searchFiles(ctx.popoutCardId ?? null, ctx.page),
    },
    {
      // Help ▸ User manual. The MENU delivers this same id, so the palette and
      // the menu are one implementation — `app.reportProblem`'s arrangement.
      //
      // `typing-ok` for its reason too: a menu click is not typing, and the
      // moment you want the manual is the moment you are stuck in front of a
      // composer. No binding — F1 would be the convention, and a focused
      // terminal's keys are the CLI's.
      id: 'app.userManual',
      titleKey: 'commands.userManual',
      categoryKey: CATEGORY_HELP,
      scope: 'typing-ok',
      run: () => deps.userManual(),
    },
    {
      // Help ▸ What the Update Changed (issue 2260): the summary of the one
      // upgrade, on screen again. The menu delivers this id, as above.
      id: 'app.whatChanged',
      titleKey: 'commands.whatChanged',
      categoryKey: CATEGORY_HELP,
      scope: 'typing-ok',
      enabled: () => deps.canShowWhatChanged(),
      run: () => deps.whatChanged(),
    },
    {
      // Help ▸ Report a problem… (#815). The MENU delivers this same id rather
      // than opening a dialog of its own, so the palette and the menu reach one
      // implementation — the `view.openFile` arrangement, for its reason.
      //
      // `typing-ok` because a menu click is not typing, and the single most
      // likely moment to reach for this is while something is going wrong in a
      // composer you are focused on. No binding: it is a once-in-a-while action
      // and the registry's keys are spoken for.
      id: 'app.reportProblem',
      titleKey: 'commands.reportProblem',
      categoryKey: CATEGORY_HELP,
      scope: 'typing-ok',
      run: () => deps.reportProblem(),
    },
    {
      // Help ▸ Feature request… (#1008). The row above, exactly: the MENU
      // delivers this id rather than opening a dialog of its own, so the
      // palette and the menu are one implementation.
      //
      // `typing-ok` for the same reason too, and a sharper one — the moment you
      // want this is the moment you are in the middle of using the app and
      // notice what it will not do, which is very often a composer you are
      // typing into. No binding: a once-in-a-while action, and the registry's
      // keys are spoken for.
      id: 'app.featureRequest',
      titleKey: 'commands.featureRequest',
      categoryKey: CATEGORY_HELP,
      scope: 'typing-ok',
      run: () => deps.featureRequest(),
    },
    {
      // "Is it better?" answered without opening a log file (#923).
      //
      // `typing-ok` for exactly the reason the row above gives, and more
      // sharply: the moment you want this is the moment typing feels slow, and
      // a command you cannot reach from the composer you are complaining about
      // is a command you reach for after the moment has passed. No binding —
      // it is a once-in-a-while reading, and the registry's keys are spoken for.
      id: 'app.perfSummary',
      titleKey: 'commands.perfSummary',
      categoryKey: CATEGORY_HELP,
      scope: 'typing-ok',
      run: () => deps.showPerfSummary(),
    },
    {
      // The answer to accretion #530 left open (#543). Removing the peek slot
      // made every file its own tab, which is what the owner asked for and
      // which has no ceiling: thirty files read over a morning are thirty tabs,
      // closed one ✕ at a time. This is the bulk gesture, and it is the
      // cheapest possible one on purpose — anything smarter (LRU, tab groups)
      // waits for evidence that this is not enough.
      //
      // PALETTE-ONLY AND UNBOUND, exactly like `session.closeAll`: a command
      // that shuts thirty panels is not one to reach by mistyping a chord, and
      // the title is what makes it findable.
      //
      // The title NAMES ITS OWN EXEMPTION, which is the pattern
      // `commands.closeAllSessions` already set with "(keeps pinned ones)".
      // Here the spared ones are the popped-out viewers — see
      // `lib/document-panels`' `closableDocuments` for the reasoning — and the
      // count below is of the closable ones only, so with a single document
      // open in its own window this greys out and says why rather than running
      // and appearing broken.
      id: 'view.closeAllDocuments',
      titleKey: 'commands.closeAllDocuments',
      categoryKey: CATEGORY_VIEW,
      scope: 'app',
      enabled: (ctx) => (ctx.closableDocumentCount ?? 0) > 0,
      disabledReasonKey: 'commands.disabled.noDocuments',
      run: () => deps.closeAllDocuments(),
    },
    {
      id: 'view.rail',
      titleKey: 'commands.toggleRail',
      categoryKey: CATEGORY_VIEW,
      binding: 'Mod+B',
      scope: 'app',
      run: () => deps.toggleRail(),
    },
    {
      // The keyboard half of P2-E14-01. The drawer is collapsed by default, so
      // §5.8's invariant — collapsing chrome never removes capability — is only
      // kept if there is a route in that does not need a mouse. There are two:
      // this chord, and the palette entry this same command provides.
      //
      // Scope 'app', like every other view toggle: Ctrl+E is `end-of-line` in
      // readline and the terminal owns every key it can see. That is not a hole
      // in the promise — the palette is reachable from inside a terminal
      // (Ctrl+Shift+P is claimed above the page, #90), and it lists this.
      //
      // Categorised under Attention rather than View: what it opens is the
      // queue, and "what needs me?" is the question a user is asking when they
      // go looking for it.
      id: 'view.events',
      titleKey: 'commands.toggleEvents',
      categoryKey: CATEGORY_ATTENTION,
      binding: 'Mod+E',
      scope: 'app',
      run: () => deps.toggleEventsDrawer(),
    },
    {
      id: 'view.tabRows',
      titleKey: 'commands.toggleTabRows',
      categoryKey: CATEGORY_VIEW,
      scope: 'app', // palette-only: a preference, not a per-minute action
      run: () => deps.toggleTabRows(),
    },
    {
      // #532's keyboard route. In VIEW and not SESSION even though a Changes
      // tab belongs to a card: the preference is the workspace's, and every
      // open Changes tab changes with it — a card-scoped command would promise
      // otherwise. Palette-only and unbound, like the tab-rows toggle above:
      // it is a habit you set once, and the visible control on the tab is
      // where you set it the other 99% of the time.
      id: 'view.diffLayout',
      titleKey: 'commands.toggleDiffLayout',
      categoryKey: CATEGORY_VIEW,
      scope: 'app',
      run: () => deps.toggleDiffLayout(),
    },
    {
      // The document viewer's Outline switch (#1017, the follow-up #1010's
      // worker reported). The chip in a viewer's toolbar was reachable by
      // mouse and by Tab, and had no entry here; the diff layout toggle above
      // is the precedent that made that an omission. Palette-only and unbound
      // for that toggle's reason. ENABLED BY THE CHIP'S OWN RULE: greyed when
      // no open document has an outline to hide.
      id: 'view.documentOutline',
      titleKey: 'commands.toggleDocumentOutline',
      categoryKey: CATEGORY_VIEW,
      scope: 'app',
      enabled: (ctx: CommandContext) => ctx.documentOutlineOffered === true,
      disabledReasonKey: 'commands.disabled.noOutline',
      run: () => deps.toggleDocumentOutline(),
    },
    {
      // The viewer's Readable width switch (#1408, the other follow-up #1404's
      // worker reported), for the Outline entry's reason above. It matters
      // more here: the chip is hidden in a pane under 600px and folds into
      // the header's "…" in a narrow one, so this is the route that does not
      // depend on the pane's width. Greyed by the chip's own rule: no open
      // document is showing rendered prose.
      id: 'view.documentMeasure',
      titleKey: 'commands.toggleDocumentMeasure',
      categoryKey: CATEGORY_VIEW,
      scope: 'app',
      enabled: (ctx: CommandContext) => ctx.documentMeasureOffered === true,
      disabledReasonKey: 'commands.disabled.noReadableWidth',
      run: () => deps.toggleDocumentMeasure(),
    },
    {
      // The keyboard route to the build identity (E15-15). Palette-only and no
      // binding: it is looked up once in a while, never in a hurry — but it has
      // to be HERE, because the palette is the standing promise that everything
      // the app can do is reachable without knowing where its chrome went
      // (§5.8). Searching "version", "build" or "about" all land on it via the
      // title text.
      id: 'help.about',
      titleKey: 'commands.about',
      categoryKey: CATEGORY_HELP,
      scope: 'app',
      run: () => deps.openAbout(),
    },
    {
      // The keyboard route to the update check (E19-03). Palette-only and
      // unbound for the same reasons as About — and here for the same reason
      // too: the menu item is easy to miss, and §5.8 says the palette is where
      // everything the app can do is reachable.
      id: 'help.checkForUpdates',
      titleKey: 'commands.checkForUpdates',
      categoryKey: CATEGORY_HELP,
      scope: 'app',
      run: () => deps.checkForUpdates(),
    },
  ];
}
