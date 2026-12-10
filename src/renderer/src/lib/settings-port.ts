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
