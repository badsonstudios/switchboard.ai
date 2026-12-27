// Command registry + keybinding dispatcher (P2-E9-01, DESIGN §5.8 + §8).
//
// Every keyboard-reachable action is a Command with a stable id, an i18n title
// key, an optional accelerator and a scope. The registry is the single source
// of truth: the palette (E9-02) renders it, the dispatcher runs it, and nothing
// else in the app binds keys globally.
//
// THE HARD RULE (host-don't-reimplement): a binding NEVER steals a keystroke
// that the CLI — or one of our own text inputs — should get. Focus inside an
// xterm surface means zero commands fire, full stop; the terminal is the real
// CLI and owns every key it sees. Our own inputs (composer, rename fields) are
// protected too, which is why every seed binding is scope 'app'.
//
// THE ONE EXCEPTION, and it is not an exception to the rule above: #90 claims
// two chords in the BROWSER process (shared/terminal-accelerators.ts), where
// they never compete with the PTY for a keystroke. Those keys never reach this
// dispatcher — they arrive as a command id instead, through
// `dispatchAccelerator` below, which runs the same registered command.
//
// Pure by construction (no React, no DOM globals beyond the event/element it is
// handed) so the whole thing is unit-testable.

// Parsing/formatting/matching an accelerator is shared with the browser process
// now (#90) and lives in shared/accelerators.ts. Re-exported here because this
// module is where the rest of the renderer looks for them, and because ONE
// matcher for both processes is the whole point.
export * from '../../../shared/accelerators';
import { KeyLike, matchesBinding, Platform } from '../../../shared/accelerators';

export type CommandScope =
  /** never fires while focus is in a text input or a terminal (the default) */
  | 'app'
  /** may fire in OUR text inputs — still never from a keystroke a terminal
   *  saw. The palette (E9-02) is the one command that uses it. */
  | 'typing-ok';

export interface CommandContext {
  /** sessions in RAIL ORDER — what "jump to session N" counts against */
  sessions: Array<{ id: string; title: string }>;
  /**
   * The ones in the workspace on screen, in the same order (issue 2252): what
   * Ctrl+1..9 and next/previous session count, so that no such key ever
   * switches project. Absent = all of them.
   */
  showing?: Array<{ id: string; title: string }>;
  /** card id of the currently focused session card, if any */
  activeCardId: string | null;
  /**
   * The session card in the POPPED-OUT window the keystroke was typed in, if
   * it was typed in one (#1214).
   *
   * `activeCardId` answers null for a popped-out card, on purpose: a command
   * typed in the main window must never act on a card that is in another one.
   * But a chord pressed IN that other window, on the session it holds, was
   * answered "No session is focused" to someone looking straight at one. This
   * is that session. Only a command that makes sense on a card in a window of
   * its own reads it (`actsInPopout`); the ones that arrange the main window
   * (the ladder, maximise, reorder) still read `activeCardId` alone.
   *
   * Optional for `activeDocumentId`'s reason. The palette never sets it: it
   * opens in the main window and acts there.
   */
  popoutCardId?: string | null;
  /** The page the keystroke was typed in, when that is not the main window's (issue 2094). */
  page?: Document;
  /**
   * Panel id of the focused §5.30 DOCUMENT viewer, if any (#533).
   *
   * A second answer to "what has the user's attention", not a replacement for
   * the first: the two are mutually exclusive (one panel is active) and every
   * card-scoped command still reads `activeCardId` alone. Only `find.open`
   * takes either, because find is the one command whose subject is a SURFACE
   * rather than a session.
   *
   * Optional, and the one optional member here: adding it as required would
   * make every command that has nothing to do with documents — and every test
   * that builds a context — declare a document it does not have.
   */
  activeDocumentId?: string | null;
  /**
   * Panel id of the focused `gitdiff-` DIFF panel, if any (#1054) — or of the
   * `allchanges-` stack since issue 1656, which `find.open` reaches the same way.
   *
   * A third answer, and deliberately not folded into either of the two above:
   * a diff panel is neither a card nor a document, and a field whose name says
   * "document" answering with a diff is how the next reader closes the wrong
   * thing. `find.open` is the only command that reads it. Optional for
   * `activeDocumentId`'s reason.
   */
  activeDiffPanelId?: string | null;
  /**
   * Does any open document have an outline to show or hide (#1017)? The same
   * question the viewer's own Outline chip is greyed by. Optional, like the
   * other document answers here.
   */
  documentOutlineOffered?: boolean;
  /** Is any open document showing rendered prose — the Readable width chip's rule (#1408)? */
  documentMeasureOffered?: boolean;
  /**
   * How many §5.30 documents a bulk close would actually take right now (#543).
   *
   * "Closable", not "open", and the difference is the whole point: a popped-out
   * viewer is deliberately spared (`lib/document-panels`' `closableDocuments`),
   * so counting it would leave `Close all documents` offered in the palette and
   * silently inert — the exact failure mode `activeGroupId` above is resolved
   * here to avoid.
   *
   * OPTIONAL, like `activeDocumentId` and for the same reason: every command
   * that has nothing to do with documents, and every test that builds a
   * context, would otherwise have to declare a count it does not have. Absent
   * means zero, which is what a harness with no dockview honestly has.
   */
  closableDocumentCount?: number;
  /**
   * The persistent group the focused card belongs to, or null.
   *
   * Here rather than looked up inside a command because the palette and the
   * dispatcher build this context at two different moments, and a command that
   * resolved membership itself would be reading the store at a third — which is
   * how an entry ends up enabled in the list and a no-op on the keyboard.
   */
  activeGroupId: string | null;
  /**
   * How many sessions are waiting on a human right now (lib/queue). Required
   * rather than optional so every dispatch site has to pass the LIVE depth —
   * a stale or omitted count would grey out the jump hotkey while sessions
   * are actually blocked, which is the one failure this command cannot have.
   */
  attentionCount: number;
}

export interface Command<Ctx extends CommandContext = CommandContext> {
  id: string;
  /** i18n key, resolved at render time by the palette (no hardcoded strings) */
  titleKey: string;
  /** interpolation for titleKey, e.g. the N in "Jump to session N" */
  titleParams?: Record<string, unknown>;
  /** i18n key for the palette's grouping header */
  categoryKey: string;
  /** accelerator, e.g. 'Mod+1'. Commands without one are palette-only. */
  binding?: string;
  scope: CommandScope;
  /** preconditions; the palette greys unmet ones out with disabledReasonKey */
  enabled?: (ctx: Ctx) => boolean;
  disabledReasonKey?: string;
  /** false = not listed in the palette at all: not something this session can ever do */
  offered?: (ctx: Ctx) => boolean;
  /**
   * Pressed in a popped-out session's window, this acts on THAT session, in
   * that window (#1214). The key bridge reads it to know the main window is
   * not to be pulled forward over the window the user is working in.
   */
  actsInPopout?: boolean;
  /**
   * This arranges cards IN THE MAIN WINDOW (the ladder, maximise): a session
   * in a window of its own has no place there to change. Refused in a popout
   * as before, but with that reason instead of "No session is focused"
   * (`command-voice`'s `refusedIn`). A flag on the command, not a guess from
   * its reason key: other commands share that key and the sentence would be
   * false for them.
   */
  arrangesMainWindow?: boolean;
  run: (ctx: Ctx) => void;
}

/**
 * Is this element one that owns its own keys? Text inputs (composer, rename
 * fields), contenteditable surfaces, and — absolutely — anything inside a
 * terminal. `terminal` is reported separately because NO scope may override it.
 */
export function classifyTarget(el: Element | null): {
  typing: boolean;
  terminal: boolean;
} {
  if (!el) return { typing: false, terminal: false };
  const terminal = !!el.closest?.('.xterm');
  if (terminal) return { typing: true, terminal: true };
  const tag = el.tagName?.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return { typing: true, terminal: false };
  if (tag === 'input') {
    // buttons/checkboxes aren't text entry — a key there is fair game
    const type = (el as HTMLInputElement).type?.toLowerCase() ?? 'text';
    const nonText = ['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file'];
    return { typing: !nonText.includes(type), terminal: false };
  }
  // attribute-based (not isContentEditable): catches nodes NESTED inside an
  // editable region, and jsdom doesn't implement the property at all
  const editable =
    (el as HTMLElement).isContentEditable ||
    !!el.closest?.('[contenteditable=""], [contenteditable="true"]');
  return { typing: editable, terminal: false };
}

export interface DispatchEvent extends KeyLike {
  isComposing?: boolean;
  /** auto-repeat from a held key — never runs a command */
  repeat?: boolean;
  target?: Element | null;
  preventDefault?: () => void;
}

/**
 * WHAT A KEYSTROKE DID — three outcomes, named (#942).
 *
 * This used to be `Command | null`, and the `null` meant two different things:
 * "no binding claimed that key" and "a binding claimed it and its command is
 * disabled right now". Only the second has anything to say — every command
 * carries a `disabledReasonKey` and §5.32's sixth rule says silence is
 * indistinguishable from a binding that has stopped working — so the two had to
 * stop wearing one return value before either could be acted on.
 *
 * `unmatched` is deliberately ONE outcome covering every no-op the app has no
 * opinion about: no binding, a chord suppressed because you are typing, a key a
 * terminal owns, an auto-repeat, mid-IME composition, an id that is no longer
 * registered. None of them is a disabled command, and none of them may speak —
 * announcing for a plain typo would be the undiscoverable noise #942 declined.
 *
 * NOT a boolean and not truthy-by-accident: the popout key bridge decides
 * whether to pull the main window forward from this answer, so `ran` has to be
 * something a call site states rather than something it infers.
 */
export type DispatchOutcome<Ctx extends CommandContext = CommandContext> =
  /** a binding matched and its command ran (it may still have thrown — see `onError`) */
  | { outcome: 'ran'; command: Command<Ctx> }
  /** a binding matched; its command is disabled right now. THE ONE THAT SPEAKS. */
  | { outcome: 'unavailable'; command: Command<Ctx> }
  /** nothing ran, and there is nothing to say about it */
  | { outcome: 'unmatched' };

/** The one `unmatched` value, so the hot path allocates nothing for the
 *  overwhelmingly common answer (every ordinary keystroke in the app). Frozen
 *  because it is shared: a caller that mutated it would change every past and
 *  future answer. */
const UNMATCHED: { outcome: 'unmatched' } = Object.freeze({ outcome: 'unmatched' });

/**
 * Run the first command whose binding matches. preventDefault() is called ONLY
 * when a command actually ran — an unmatched key must reach whatever would have
 * got it anyway, and a DISABLED command is not an exception: it changed nothing,
 * so the key still belongs to whoever would have had it.
 *
 * A matched-but-disabled command stops the scan rather than letting a later
 * command claim the same accelerator as a fallback: one key, one meaning. Since
 * #942 it also says which command it was, so the caller can announce the reason
 * the palette already renders beside the dimmed entry.
 *
 * Fail-open (a hard constraint): a throwing command must never escape into the
 * keydown handler, where an uncaught error could wedge the renderer.
 */
export function dispatch<Ctx extends CommandContext>(
  e: DispatchEvent,
  commands: Array<Command<Ctx>>,
  ctx: Ctx,
  platform: Platform,
  onError?: (err: unknown, commandId: string) => void,
): DispatchOutcome<Ctx> {
  if (e.isComposing) return UNMATCHED; // mid-IME composition (same rule as the composer)
  if (e.repeat) return UNMATCHED; // holding Ctrl+N must not queue nine folder pickers
  const { typing, terminal } = classifyTarget(e.target ?? null);
  if (terminal) return UNMATCHED; // the CLI owns every key it can see
  for (const cmd of commands) {
    if (!cmd.binding) continue;
    if (typing && cmd.scope !== 'typing-ok') continue;
    if (!matchesBinding(e, cmd.binding, platform)) continue;
    if (!isAvailable(cmd, ctx, onError)) return { outcome: 'unavailable', command: cmd };
    e.preventDefault?.();
    return { outcome: 'ran', command: runCommand(cmd, ctx, onError) };
  }
  return UNMATCHED;
}

/**
 * `enabled`, evaluated fail-open-ish: a predicate that THROWS is treated as
 * "not available" rather than being allowed to escape into a key handler.
 */
function isAvailable<Ctx extends CommandContext>(
  cmd: Command<Ctx>,
  ctx: Ctx,
  onError?: (err: unknown, commandId: string) => void,
): boolean {
  try {
    return !cmd.enabled || cmd.enabled(ctx);
  } catch (err) {
    onError?.(err, cmd.id);
    return false;
  }
}

/** Run a command, swallowing its throw. The ONE place a command is invoked. */
function runCommand<Ctx extends CommandContext>(
  cmd: Command<Ctx>,
  ctx: Ctx,
  onError?: (err: unknown, commandId: string) => void,
): Command<Ctx> {
  try {
    cmd.run(ctx);
  } catch (err) {
    onError?.(err, cmd.id);
  }
  return cmd;
}

/**
 * Run a command claimed ABOVE the renderer (#90): the browser process matched
 * one of the two allowlisted chords in `before-input-event` and sends us its
 * id, because the keystroke itself was stopped before the page — and therefore
 * before the PTY — could see it.
 *
 * NOT a second command path: it runs the same registered command, through the
 * same enabled-check and the same fail-open guard as `dispatch`. What it does
 * differently is the one thing the mechanism exists for — a TERMINAL target
 * does not veto it. That is not a hole in the hard rule: the key was taken
 * before the terminal ever had a claim on it.
 *
 * TWO SOURCES REACH HERE, not one (#569). The allowlisted chords, as above —
 * and the File menu's `Open File…` CLICK, which is not a keystroke at all and
 * never took a key from anybody. A menu click carries no terminal target and no
 * typing target worth honouring, which is why `view.openFile` is `typing-ok`:
 * gated on focus, the menu item did nothing at all with the composer focused.
 *
 * Everything else still applies. `target` is the element that had focus when
 * the chord was pressed, and outside a terminal the ordinary scope rule holds —
 * so a command that must not fire while you are typing still doesn't.
 */
export function dispatchAccelerator<Ctx extends CommandContext>(
  commandId: string,
  commands: Array<Command<Ctx>>,
  ctx: Ctx,
  target: Element | null,
  onError?: (err: unknown, commandId: string) => void,
): DispatchOutcome<Ctx> {
  const cmd = commands.find((c) => c.id === commandId);
  if (!cmd) return UNMATCHED; // an id we no longer register: nothing to run, never a throw
  const { typing, terminal } = classifyTarget(target);
  if (typing && !terminal && cmd.scope !== 'typing-ok') return UNMATCHED;
  // Matched and disabled, exactly as in `dispatch` and announced the same way
  // (#942). Of the two sources above, the CHORDS are the ones that need it most:
  // they are claimed above the renderer precisely so they work from inside a
  // session terminal, where nothing else the user presses has any effect at all.
  // A disabled MENU item reaching here would speak too, which is right for the
  // same reason — a menu click that produces nothing is the same silence — and
  // is not a case that exists today: neither command #569 routes through here
  // carries an `enabled` predicate.
  if (!isAvailable(cmd, ctx, onError)) return { outcome: 'unavailable', command: cmd };
  return { outcome: 'ran', command: runCommand(cmd, ctx, onError) };
}

/** the accelerator bound to a command id, or '' — for tooltips and the palette */
export function bindingFor<Ctx extends CommandContext>(
  commands: Array<Command<Ctx>>,
  id: string,
): string {
  return commands.find((c) => c.id === id)?.binding ?? '';
}
