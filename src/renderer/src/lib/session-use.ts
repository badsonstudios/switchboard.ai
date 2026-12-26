// "The user is working in this session", for the project Ctrl+Shift+N makes a
// worktree in (issue 2237). A click in the Sessions list counts until the user is in a session
// again, also in the one that was in front all along, where nothing in the
// store changes.
//
// WHAT COUNTS IS THE USER, NOT THE FOCUS. The app puts the keyboard back into a
// session by itself, after a click on a project's header or a form that closed,
// and that says nothing. So it takes a press or a key IN a session's panel or on
// its tab, or focus that arrives there right after a key that goes places (Tab,
// a shortcut).
import { sessionStore } from '../store/session-store';
import type { Clicked } from './clicked-place';
import { getPopoutWindows, subscribePopoutWindows } from './popout-windows';

/** How long after such a key the focus it moved may arrive. */
const GOES_MS = 1000;
const BARE = ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta'];

/**
 * The session whose panel or tab this is in; null for a file's, the list, a
 * menu, a form. The open tab of the group says whose panel it is, in every
 * window. Duck-typed: in a popped-out one `instanceof Element` is false.
 */
function sessionAt(target: EventTarget | null): string | null {
  const el = target as Element | null;
  if (typeof el?.closest !== 'function') return null;
  const of = (within: Element | null | undefined, sel: string): string | null =>
    within?.querySelector(sel)?.getAttribute('data-last-prompt-for') ?? null;
  const tab = el.closest('.dv-tab');
  // its close button is not a way into it; the word that says "waiting" is
  if (tab) return el.closest('button:not([data-dismiss-waiting])') ? null : of(tab, '[data-last-prompt-for]');
  return of(el.closest('.dv-content-container')?.closest('.dv-groupview'), '.dv-active-tab [data-last-prompt-for]');
}

/** Called once, by App; returns the teardown. `last` is what was clicked, or worked in, last. */
export function watchSessionUse(
  last: { read: () => Clicked; note: (what: Clicked) => void },
  mainWindow: Window = window
): () => void {
  /** where the user was seen last, and what that left: the same again is nothing new */
  let settled: { target: EventTarget | null; as: Clicked } | null = null;
  let wentAt = -Infinity;

  const used = (target: EventTarget | null): void => {
    const held = last.read();
    // this runs for every key typed, and nearly always ends here
    if (held === null && getPopoutWindows().length === 0) return;
    if (settled?.target === target && settled.as === held) return;
    const id = sessionAt(target);
    if (!id) return;
    // the one in front needs no note; one in a window of its own is not "in front"
    const as: Clicked = id === sessionStore.getState().activeCard ? null : { session: id };
    if (as !== held) last.note(as);
    settled = { target, as };
  };
  const on = {
    pointerdown: (e: Event): void => {
      wentAt = -Infinity;
      if ((e as PointerEvent).button === 0) used(e.target);
    },
    keydown: (e: Event): void => {
      const k = e as KeyboardEvent;
      if (BARE.includes(k.key)) return;
      const shortcut = k.ctrlKey || k.metaKey || k.altKey;
      wentAt = shortcut || k.key === 'Tab' || k.key === 'F6' ? performance.now() : -Infinity;
      // a shortcut is for the app, wherever the keyboard is
      if (!shortcut) used(k.target);
    },
    focusin: (e: Event): void => {
      if (performance.now() - wentAt < GOES_MS) used(e.target);
    },
  };

  const kinds = ['pointerdown', 'keydown', 'focusin'] as const;
  const watched = new Map<Window, () => void>();
  const watch = (win: Window): void => {
    if (watched.has(win)) return;
    // CAPTURE: much of what is in a session keeps its own keys and presses
    for (const k of kinds) win.addEventListener(k, on[k], { capture: true, passive: true });
    watched.set(win, () => {
      try {
        for (const k of kinds) win.removeEventListener(k, on[k], { capture: true });
      } catch {
        // a window the OS already took: nothing left to detach from
      }
    });
  };
  const unwatch = (win: Window): void => {
    watched.get(win)?.();
    watched.delete(win);
  };
  watch(mainWindow);
  for (const p of getPopoutWindows()) watch(p.win);
  const off = subscribePopoutWindows({ added: watch, removed: unwatch });
  return () => {
    off();
    for (const win of [...watched.keys()]) unwatch(win);
  };
}
