// A key that did its work, and is still down (issue 2191).
//
// A press that moves the keyboard to another control leaves the key held for a
// moment, and the keyboard repeats a held key. The repeats go to the control
// the press arrived at: Enter on a search result went to the setting's first
// button, and the next repeat pressed that button.

/**
 * Nothing in the window hears `key` again until it is let go: not its repeats,
 * and not its release (a button acts on the release of Space).
 *
 * A press of `key` that is not a repeat ends it too, and is heard. The key was
 * let go where this window could not see it, in another program.
 */
export function swallowUntilReleased(key: string, view: Window): void {
  const stop = (): void => {
    view.removeEventListener('keydown', onKey, true);
    view.removeEventListener('keyup', onKey, true);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== key) return;
    if (e.type === 'keyup') stop();
    else if (!e.repeat) return stop();
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  // capture, on the window: before anything in the page
  view.addEventListener('keydown', onKey, true);
  view.addEventListener('keyup', onKey, true);
}
