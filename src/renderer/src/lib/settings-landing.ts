// Arriving at a setting picked in Settings' search box (issue 2191): the
// outline every jump in the app ends with (`landing-flash`), and the keyboard
// on the setting's first control.
import { firstUsable } from './focus-keeper';
import { flashLanding } from './landing-flash';

/** On a control that is not what a setting is about, such as its own Reset. */
export const MINOR_SELECTOR = '[data-settings-minor]';

/** How long a control that is still greyed out is waited for. */
const WAIT_MS = 5000;

/**
 * Outline `setting` and put the keyboard on its first control.
 *
 * Some controls are greyed out until main has said what they are set to, which
 * for the PM sessions tab is after the tab is shown. The setting itself holds
 * the keyboard until then, and keeps it when there is nothing in it to use.
 */
export function landOnSetting(setting: HTMLElement): void {
  flashLanding(setting);
  const toControl = (): boolean => {
    const control = firstUsable(setting, MINOR_SELECTOR);
    control?.focus({ preventScroll: true });
    return control !== null;
  };
  if (toControl()) return;
  if (!setting.hasAttribute('tabindex')) {
    setting.tabIndex = -1;
    setting.addEventListener('blur', () => setting.removeAttribute('tabindex'), { once: true });
  }
  setting.focus({ preventScroll: true });
  const watch = new MutationObserver(() => {
    if (setting.ownerDocument.activeElement !== setting || toControl()) stop();
  });
  const timer = setTimeout(() => watch.disconnect(), WAIT_MS);
  const stop = (): void => {
    clearTimeout(timer);
    watch.disconnect();
  };
  watch.observe(setting, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
}
