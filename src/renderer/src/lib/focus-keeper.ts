// Keeping the keyboard inside a dialog when the control that had it goes away
// (#1745).
//
// THE BUG CLASS. A dialog's Escape handler lives on the dialog, so it only
// hears keys while focus is somewhere inside it. A focused button that greys
// itself out (Save after it saved, Reset after it reset, a test that is
// running) or is taken away (Forget after it forgot, a reset that is no longer
// needed) leaves focus on the page body. From there Escape reaches nothing and
// Tab starts again at the top of the app behind the dialog. Quick phrases
// (issue 1712), the AIs tab and Phone push had each fixed it for themselves;
// every other section of Settings had the same gap or would have, the next
// time somebody added a button.
//
// ONE SAFEGUARD FOR THE WHOLE DIALOG, so a section that forgets is still
// covered. While the dialog is open and on top:
//
//  - focus that falls to the body is put back. When the control that had it
//    was TAKEN AWAY, on the first control still usable in the same setting
//    (`data-settings-item`), or on the dialog itself when that setting has
//    none. When it is still there but GREYED, on the dialog itself: it is
//    usually greyed only while its press runs, and a neighbour would be a
//    control that changes something (a radio, a box) for a moment that is
//    about to end. Found two ways,
//    because browsers differ in what they announce: a `focusout` with nowhere
//    to go, and any `disabled` / removal inside the dialog. Checked again a
//    tick later, so a section's own, better placement goes first and is left
//    alone (this only ever acts on the body);
//  - a control that was greyed out UNDER the keyboard (a press that runs for a
//    moment) gets the keyboard back when it is usable again, as long as
//    nobody did anything in between (moved focus, typed, clicked);
//  - a key pressed while focus is on the body is taken back into the dialog
//    first (onto the dialog itself, so Enter or Space cannot press something
//    it was never aimed at), and Escape closes it. The backstop for any
//    timing the two above lose: a key press is its own task, after
//    everything has settled.
//
// Sections still place focus themselves where they know better (Quick
// phrases, the AIs rows, Note colours' Reset, Phone push's Save and Forget).
import React from 'react';

/** What groups controls into one setting. `SettingItem` writes it. */
export const FOCUS_GROUP_SELECTOR = '[data-settings-item]';

/** Anything the keyboard can sit on, before the disabled / hidden filter. */
const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

/** Has focus fallen out of every control, onto the page itself? */
export function focusIsLost(doc: Document): boolean {
  const a = doc.activeElement;
  return !a || a === doc.body || a === doc.documentElement;
}

/**
 * The first control in `scope` the keyboard can actually land on. `skip` is a
 * selector for the ones not to choose.
 */
export function firstUsable(scope: Element, skip?: string): HTMLElement | null {
  for (const el of Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE))) {
    if (el.matches(':disabled')) continue;
    if (skip && el.closest(skip)) continue;
    // out of the tab order on purpose (a roving list, a focus target for a
    // section's own rescue): not somewhere Tab would have taken you
    if (el.getAttribute('tabindex') === '-1') continue;
    if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'hidden') continue;
    if (el.closest('[hidden], [inert]')) continue;
    // one stop per radio group, the chosen one, as Tab has it
    if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'radio' && !(el as HTMLInputElement).checked) {
      continue;
    }
    return el;
  }
  return null;
}

/**
 * Keep the keyboard inside `dialog` while `active` (open and the top modal).
 * `onEscape` is what Escape does when it is pressed with focus on the body:
 * the dialog's own close.
 */
export function useFocusKeeper(
  dialog: React.RefObject<HTMLElement | null>,
  active: boolean,
  onEscape: () => void
): void {
  // the latest close, without re-arming everything when its identity changes
  const escape = React.useRef(onEscape);
  escape.current = onEscape;

  React.useEffect(() => {
    const box = dialog.current;
    if (!active || !box) return;
    const doc = box.ownerDocument;
    const view = doc.defaultView;
    let live = true;
    /** the control that last had focus inside the dialog */
    let last: HTMLElement | null = null;
    /** ...and its setting, taken at the time: a removed control has none */
    let lastGroup: Element | null = null;
    /** a control greyed out under the keyboard, owed it back when usable */
    let owed: HTMLElement | null = null;
    /** where this keeper last put focus, so a user's own move is not undone */
    let placed: HTMLElement | null = null;
    const timers = new Set<number>();

    /** `onto`: 'box' for the key backstop, which must not aim at a control */
    const rescue = (onto?: 'box'): void => {
      if (!live || !box.isConnected || !focusIsLost(doc)) return;
      const from = last;
      const greyed = !!from && from.isConnected && box.contains(from) && from.matches(':disabled');
      if (greyed) owed = from;
      const group = lastGroup;
      const near =
        onto === 'box' || greyed || !group || !group.isConnected || !box.contains(group) ? null : firstUsable(group);
      const target = near ?? box;
      // BEFORE the focus call, which fires `focusin` synchronously: that
      // handler must see this move as the keeper's own
      placed = target;
      target.focus({ preventScroll: true });
      // a control styled out of sight takes no focus: the dialog, then
      if (target !== box && doc.activeElement !== target) {
        placed = box;
        box.focus({ preventScroll: true });
      }
    };
    const giveBack = (): void => {
      const want = owed;
      if (!live || !want) return;
      if (!want.isConnected) {
        owed = null;
        return;
      }
      if (want.matches(':disabled')) return;
      owed = null;
      // only if the keyboard is still where this keeper left it
      if (doc.activeElement === placed || focusIsLost(doc)) want.focus({ preventScroll: true });
    };
    const later = (): void => {
      if (!view) return;
      const id = view.setTimeout(() => {
        timers.delete(id);
        rescue();
      }, 0);
      timers.add(id);
    };

    const onFocusIn = (e: FocusEvent): void => {
      const el = e.target as HTMLElement | null;
      if (el && el !== box) {
        last = el;
        lastGroup = el.closest(FOCUS_GROUP_SELECTOR);
      }
      if (el !== placed) {
        // the user went somewhere of their own: nothing is owed any more
        placed = null;
        if (el !== owed) owed = null;
      }
    };
    const onFocusOut = (e: FocusEvent): void => {
      if (!e.relatedTarget) later();
    };
    // typing or clicking where the keeper left you is yours: nothing is owed
    const onUse = (): void => {
      placed = null;
      owed = null;
    };
    const watch =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            rescue();
            giveBack();
            later();
          });
    watch?.observe(box, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['disabled', 'hidden'],
    });
    const onKey = (e: KeyboardEvent): void => {
      if (!live || !focusIsLost(doc)) return;
      rescue('box');
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        escape.current();
      }
    };

    box.addEventListener('focusin', onFocusIn);
    box.addEventListener('focusout', onFocusOut);
    box.addEventListener('keydown', onUse);
    box.addEventListener('pointerdown', onUse);
    // CAPTURE, on the document: with focus on the body, the dialog's own
    // handler never sees the key, and this has to run before the app's
    // shortcuts decide the key is theirs
    doc.addEventListener('keydown', onKey, true);
    return () => {
      live = false;
      watch?.disconnect();
      for (const id of timers) view?.clearTimeout(id);
      box.removeEventListener('focusin', onFocusIn);
      box.removeEventListener('focusout', onFocusOut);
      box.removeEventListener('keydown', onUse);
      box.removeEventListener('pointerdown', onUse);
      doc.removeEventListener('keydown', onKey, true);
    };
  }, [dialog, active]);
}
