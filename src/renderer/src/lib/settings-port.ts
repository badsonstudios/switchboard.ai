// A way for a control deep inside a card to open Settings (#1294).
//
// The Settings window is the App's, and a card's composer sits several
// components and a dockview panel away from it — in a popout, in another
// window's document altogether. Threading a callback down through every layer
// for one menu item ("Manage AIs…") would touch a dozen props; this is the
// prompt-port pattern instead: the App registers the opener once, and anything
// can ask for it. Same JS realm in a popout (the opener's), so one registration
// serves every window.
import type { SettingsSection } from './settings-sections';

/**
 * The App's `openSettings`. `item` (#1712) is a `data-settings-item` on that
 * section's tab to scroll to, for a link that names one setting rather than a
 * whole tab ("Edit phrases…" names Quick phrases on the Sessions tab).
 */
type SettingsOpener = (section: SettingsSection | null, item?: string | null) => void;

let opener: SettingsOpener | null = null;

/** The App's `openSettings`. Returns the unregister. */
export function registerSettingsOpener(fn: SettingsOpener): () => void {
  opener = fn;
  return () => {
    if (opener === fn) opener = null;
  };
}

/**
 * Open Settings at `section`, scrolled to `item` when one is named. False when
 * nothing is registered (a test, a torn-down app).
 */
export function openSettingsAt(section: SettingsSection | null, item?: string): boolean {
  if (!opener) return false;
  try {
    if (item === undefined) opener(section);
    else opener(section, item);
    return true;
  } catch {
    return false;
  }
}

/** What the raise is logged as, in main's focus log. */
export interface SettingsRaiseTrace {
  cardId?: string;
  via?: string;
}

/**
 * Open Settings from a control that may be in a POPPED-OUT window (#1745).
 *
 * Settings is drawn in the MAIN window. Asked for from a popout, that window
 * is brought forward first, or the click seems to do nothing: Settings opens
 * behind the window you are looking at. "Manage AIs…" in a popout did exactly
 * that; "Edit phrases…" (issue 1712) had its own copy of the raise, which now
 * lives here for every caller.
 *
 * MAIN DOES THE RAISING: a renderer's own `window.focus()` does not raise a
 * window on Windows (#571, `raisePopoutWindow`). The DOM call goes first
 * anyway, for the same reasons `openDispatch` gives: it is synchronous and
 * free, and a wiring with no bridge (the unit harness) still does that much.
 * `window` and `document` here are the MAIN window's, whichever window the
 * click came from: a popout runs this same JavaScript. `from` is the control
 * that was used, and its document says which window that was.
 */
export function openSettingsFrom(
  from: Element | null | undefined,
  section: SettingsSection | null,
  item?: string,
  trace?: SettingsRaiseTrace
): boolean {
  const doc = from?.ownerDocument;
  if (doc && doc !== document) raiseMainWindow(trace);
  return openSettingsAt(section, item);
}

function raiseMainWindow(trace?: SettingsRaiseTrace): void {
  try {
    window.focus();
    void window.switchboard?.raiseMain?.(trace)?.catch?.(() => {});
  } catch {
    // fail-open: Settings still opens; at worst it is behind the popout
  }
}
