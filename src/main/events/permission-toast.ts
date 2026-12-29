// Actionable permission toasts (P2-E14-04, §5.9): the OS toast for a
// `needs-permission` event carries **Allow / Deny**, so the question can be
// answered without the app ever coming to the front.
//
// **One decision path, N surfaces.** The approval bar, the Events panel's
// inline buttons, the batch band and this toast all end at the same
// `decidePermission` in `sessions/ipc.ts` — the very function
// `sessions:decidePermission` calls. A toast that had its own route to the CLI
// would be a fifth opinion about what "allow" means; this one is a fourth
// button on the same wire.
//
// Everything here is electron-free on purpose. `main/index.ts` is the only file
// allowed to touch `Notification` (the rule `rules-engine.ts` set up), so what
// it hands us is a `ClosableToast` — anything with `close()`. That is what lets
// the routing, the withdrawal and the dead-session case be unit-tested without
// a desktop, which matters because the one thing NO automated test can do is
// press a button on a real OS toast.
import { createHash } from 'node:crypto';
import { errorText } from '../../shared/error-text';
import type { Logger } from '../log/logger';
import type { Translate } from '../../shared/i18n';
import type { ToastButton } from './permission-toast-text';

export type ToastDecision = Exclude<ToastButton, 'open'>;

/**
 * The toast's id (its Windows Tag), derived from the request it asks about
 * (#675).
 *
 * A press in the Action Center reaches the app through COM, as a string
 * Electron builds from its own toast template: `type=action&action=<index>&tag=<tag>`.
 * The tag is the only part that says WHICH toast, so it has to lead back to the
 * request. Not the request id itself: that is `stream:<session>:<native id>`,
 * longer than the 64 characters Windows allows a Tag. A hash is short, made of
 * characters that need no escaping in that string, and the same every time.
 */
const TAG_PREFIX = 'sb';
export function toastTag(requestId: string): string {
  return TAG_PREFIX + createHash('sha256').update(requestId).digest('hex').slice(0, 30);
}

/** What Electron hands `Notification.handleActivation` (its ActivationArguments). */
export interface ToastActivation {
  type: string;
  actionIndex?: number;
  arguments: string;
}

/** the tag a COM activation names, if it names one */
export function activationTag(args: string): string | undefined {
  try {
    return new URLSearchParams(args).get('tag') || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The catalog key for each button's label (#471).
 *
 * **Allow and Deny are the approval bar's own keys**: the toast is one more
 * button on the bar's wire, so it has the bar's WORDS, and nobody can retitle
 * one without the other.
 */
const BUTTON_KEYS: Readonly<Record<ToastButton, string>> = {
  allow: 'approval.allow',
  deny: 'approval.deny',
  open: 'notification.open',
};

/**
 * The buttons to attach, in the user's language and in the order `press`
 * decodes: the OS reports a press as an INDEX into them. Which ones a request
 * gets is `permission-toast-text`'s to say, and the SAME list goes to `track`.
 *
 * `Electron.NotificationAction`-compatible by structure and not by import: this
 * module stays electron-free (see the header).
 */
export function toastButtonActions(
  buttons: readonly ToastButton[],
  t: Translate
): Array<{ type: 'button'; text: string }> {
  return buttons.map((b) => ({ type: 'button' as const, text: t(BUTTON_KEYS[b]) }));
}

/**
 * Which platforms can actually show a button on a toast — **verified against
 * Electron 43's own API docs, not assumed** (the standing rule: never guess a
 * contract).
 *
 * `NotificationConstructorOptions.actions` and the `'action'` event are both
 * annotated `@platform darwin,win32` in `electron.d.ts` (generated from
 * `docs/api/notification.md`); Windows toast actions landed in the 40.x line.
 * The old folklore that actions are macOS-only is out of date, and this
 * codebase would have been wrong to act on it.
 *
 * Linux gets no buttons — gnome/KDE notification actions are not exposed
 * through Electron's `Notification` — so there the toast is a one-gesture
 * SHORTCUT instead: clicking it raises the app onto the card that is asking.
 * That path is wired on every platform, because it is also the honest fallback
 * for the two cases where buttons are supported but may not render: an unsigned
 * macOS build (Apple requires a signed app with `NSUserNotificationAlertStyle`
 * = `alert`), and a Windows dev run with no Start-Menu shortcut carrying the
 * AppUserModelID + ToastActivatorCLSID.
 */
export function toastActionsSupported(platform: NodeJS.Platform): boolean {
  return platform === 'darwin' || platform === 'win32';
}

/** The one thing this module needs from a live OS notification. */
export interface ClosableToast {
  close(): void;
}

/** A toast that is out there: what it offered, and where its question is. */
interface LiveToast {
  toast: ClosableToast;
  buttons: readonly ToastButton[];
  cardId: string | null;
}

export interface PermissionToastDeps {
  /**
   * The app's single decision path. Returns FALSE when nothing holds that
   * request any more — a session that died, or a verdict that already landed
   * from another surface.
   */
  decide: (requestId: string, decision: ToastDecision, reason?: string) => boolean;
  /** raise the app onto the card that is asking (the click path) */
  reveal: (cardId: string | null) => void;
  log?: Logger;
}

/**
 * The live toasts, keyed by the request each one is asking about.
 *
 * The map exists for WITHDRAWAL. A permission answered in the approval bar
 * while a toast for it is sitting in the notification centre leaves a button
 * that looks live and is not — press it and the CLI has long since moved on.
 * `withdraw` is called from both permission routers' `onPermissionResolved`,
 * so every decision (including one made by this toast) takes its own toast
 * down.
 */
export class PermissionToasts {
  private readonly open = new Map<string, LiveToast>();
  /** tag → the request it asks about, for an Action Center press (#675) */
  private readonly byTag = new Map<string, string>();
  /** every tag this run has shown: a few dozen strings a day, kept for the run */
  private readonly shown = new Set<string>();

  constructor(private readonly deps: PermissionToastDeps) {}

  /** how many toasts are currently believed to be on screen (tests, logging) */
  get size(): number {
    return this.open.size;
  }

  /**
   * Remember a toast we just showed. A second toast for the same request
   * replaces the first — `show()` on a fresh notification supersedes the old
   * one at the OS level anyway, so keeping the stale handle would mean
   * withdrawing the wrong object.
   *
   * `buttons` is what THIS toast was given, in order: a press is read against
   * it, so a toast that had no Allow can never allow (issue 2397).
   */
  track(
    requestId: string,
    toast: ClosableToast,
    cardId: string | null,
    buttons: readonly ToastButton[]
  ): void {
    this.open.get(requestId)?.toast.close();
    this.open.set(requestId, { toast, cardId, buttons });
    const tag = toastTag(requestId);
    this.byTag.set(tag, requestId);
    this.shown.add(tag);
  }

  /** is a toast for this request still out there (not yet decided or withdrawn) */
  isLive(requestId: string): boolean {
    return this.open.has(requestId);
  }

  /**
   * The toast OBJECT's own `action` event. Electron may report the same press
   * through `activated` as well (#675), in either order; whichever is second
   * finds nothing live and does nothing. Never a second verdict.
   */
  pressed(requestId: string, index: number): void {
    this.press(requestId, index);
  }

  /** the toast object's own `click` event, under the same one-press rule */
  clicked(requestId: string): void {
    const live = this.open.get(requestId);
    if (live) this.activate(requestId, live.cardId);
  }

  /**
   * A toast was pressed and Windows told us through COM (#675) — the only way
   * a press in the Action Center arrives, and ALSO, per Electron's docs, a
   * second report of a press whose `Notification` object is still alive. So
   * this and the object's own `action`/`click` events can both fire for one
   * press; whichever comes second finds the request no longer live and does
   * nothing. Never a second verdict.
   *
   * A tag this run never showed is a toast from before a restart: the request
   * it asked about died with that run. The press still means "take me there",
   * so it raises the window, and decides nothing.
   */
  activated(details: ToastActivation): void {
    const tag = activationTag(details.arguments);
    // Not a permission toast (an ordinary rule's toast has Electron's own
    // random tag): none of this module's business, and a click on one did
    // nothing before #675 either.
    if (!tag || !tag.startsWith(TAG_PREFIX)) return;
    const requestId = this.byTag.get(tag);
    if (requestId === undefined) {
      // Ours, and already settled: the object's own event got there first, or
      // the request was answered elsewhere. Nothing left to do, and raising the
      // window now would answer an Allow with a window in your face.
      const ours = this.shown.has(tag);
      this.deps.log?.info('a toast was pressed that nothing is waiting on', {
        type: details.type,
        tag,
        settledThisRun: ours,
      });
      // From an earlier run (or a cold start from the Action Center): show the app.
      if (!ours) this.reveal(null);
      return;
    }
    if (details.type === 'action') {
      this.press(requestId, details.actionIndex ?? -1);
    } else {
      this.clicked(requestId);
    }
  }

  private reveal(cardId: string | null): void {
    try {
      this.deps.reveal(cardId);
    } catch (err) {
      this.deps.log?.warn('raising the window from a toast failed', { error: errorText(err) });
    }
  }

  /**
   * A button was pressed. `index` is what the OS reported, into the buttons
   * this very toast had. A toast that is no longer live decides nothing.
   *
   * An index we did not attach decides NOTHING: a desktop that reports a
   * button we never rendered is telling us something we do not understand, and
   * guessing "they probably meant allow" is the one failure mode a permission
   * prompt may never have.
   */
  press(requestId: string, index: number): boolean {
    const live = this.open.get(requestId);
    if (!live) return false;
    const button = live.buttons[index];
    if (button === 'open') {
      this.activate(requestId, live.cardId);
      return false;
    }
    if (!button) {
      this.deps.log?.warn('a permission toast reported a button this build never attached', {
        requestId,
        index,
      });
      return false;
    }
    return this.decide(requestId, button);
  }

  /**
   * Send the verdict. Public because it is also the seam a test — and any
   * future surface — answers through.
   *
   * A request nobody holds any more is the DEAD-SESSION case: the session
   * exited, or the bar answered first, and the toast outlived it. It logs and
   * withdraws itself; it must never throw, because this runs on an OS callback
   * in the main process where an exception is a crash dialog (P6).
   */
  decide(requestId: string, decision: ToastDecision): boolean {
    let delivered = false;
    try {
      delivered = this.deps.decide(requestId, decision);
    } catch (err) {
      this.deps.log?.warn('a permission toast decision threw', {
        requestId,
        decision,
        error: errorText(err),
      });
    }
    // Both outcomes are logged at the level they deserve: a delivered verdict
    // is a thing the user did (info), an undelivered one is a button that did
    // nothing and is exactly what someone greps for afterwards (warn).
    if (delivered) {
      this.deps.log?.info('permission decided from an OS toast', { requestId, decision });
    } else {
      this.deps.log?.warn('a permission toast answered a request nobody is holding', {
        requestId,
        decision,
      });
    }
    // Either way the toast is stale: the verdict landed, or there was nothing
    // to land on.
    this.withdraw(requestId);
    return delivered;
  }

  /**
   * The toast BODY was clicked — not a verdict, a shortcut. Raise the app onto
   * the card that is asking and let the approval bar do the rest.
   *
   * This is deliberately NOT "allow": a click is how you dismiss a notification
   * by reflex, and reflex must not be able to grant a tool call.
   */
  activate(requestId: string, cardId: string | null): void {
    this.deps.log?.info('a permission toast was clicked', { requestId, cardId: cardId ?? '' });
    try {
      this.deps.reveal(cardId);
    } catch (err) {
      this.deps.log?.warn('raising the window from a permission toast failed', {
        requestId,
        error: errorText(err),
      });
    }
    // The toast has done its job; the window is the surface now.
    this.withdraw(requestId);
  }

  /**
   * This request was decided (or released) somewhere — the bar, the Events
   * panel's inline buttons, the batch band, a session teardown, or this toast.
   * Take the toast down.
   *
   * A toast is tracked until its request resolves, NOT until the OS says the
   * toast closed — deliberately, and Electron's own docs are why: on Windows a
   * toast that times out emits `close` and then **lives on in the Action
   * Center**, where `close()` still removes it. Dropping the handle on that
   * event would leave exactly the artefact this method exists to prevent, a
   * live-looking **Allow** for a question that was settled ten minutes ago.
   * Nothing leaks: every permission resolves (a verdict, or the teardown
   * releasing its holds), and every resolution comes through here.
   *
   * Idempotent and never throws: `close()` on a notification the OS has already
   * retired is allowed to fail, and a failure here must not cost the caller,
   * which is a permission router mid-decision.
   */
  withdraw(requestId: string): void {
    const live = this.open.get(requestId);
    // The common case by far: every permission in the app resolves through
    // here, and almost none of them had a toast. Nothing to log, nothing to do.
    if (!live) return;
    this.open.delete(requestId);
    this.byTag.delete(toastTag(requestId));
    // The e2e proof that a verdict from another surface really takes the toast
    // down (`e2e/permission-toast.spec.ts`) — and, in the field, the line that
    // says a stale Allow button was cleaned up rather than left live.
    this.deps.log?.info('permission toast withdrawn', { requestId });
    try {
      live.toast.close();
    } catch (err) {
      this.deps.log?.warn('withdrawing a permission toast failed', {
        requestId,
        error: errorText(err),
      });
    }
  }

  /** Every toast goes — used when the app is shutting down. */
  withdrawAll(): void {
    for (const requestId of [...this.open.keys()]) this.withdraw(requestId);
  }
}
