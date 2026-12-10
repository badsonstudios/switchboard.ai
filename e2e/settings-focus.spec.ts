// The keyboard stays inside Settings when the control that had it greys out
// or goes away (#1745).
//
// What only the real app can show: WHEN Chromium takes focus off a control it
// has just greyed out. jsdom never does (the unit tests blur by hand), and
// Chromium does it a moment later, after the next style update, not in the
// same task. The window's safeguard (`lib/focus-keeper`) has to catch both
// that and a control that is removed outright, and Escape has to close
// Settings in every case — including a key pressed before the safeguard has
// put focus back.
import { test, expect, Page, Locator } from '@playwright/test';
import { launchApp, LaunchedApp, openSettings } from './fixtures/app';

const settings = (w: Page): Locator => w.getByRole('dialog', { name: 'Settings' });

/** Is the keyboard somewhere inside the Settings window (and not on the page)? */
const focusInside = (w: Page): Promise<boolean> =>
  w.evaluate(() => {
    const d = document.querySelector('[role="dialog"][aria-label="Settings"]');
    const a = document.activeElement;
    return !!d && !!a && a !== document.body && d.contains(a);
  });

/**
 * A button planted in the Theme setting, focused. The app has no button that
 * greys itself out on every machine without a service behind it, so the test
 * makes one: what is being tested is the window, not any one section.
 */
async function plantFocusedButton(w: Page): Promise<void> {
  await w.evaluate(() => {
    const item = document.querySelector('[data-settings-item="theme"]')!;
    const b = document.createElement('button');
    b.setAttribute('data-e2e-planted', '');
    b.textContent = 'planted';
    item.appendChild(b);
    b.focus();
  });
  await expect.poll(() => w.evaluate(() => document.activeElement?.hasAttribute('data-e2e-planted') ?? false)).toBe(true);
}

test.describe('Settings keeps the keyboard (#1745)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('a greyed or removed button leaves focus inside, and Escape still closes Settings', async () => {
    a = await launchApp();
    const w = a.window;

    // ── a real section: Note colours' Reset greys itself out ────────────────
    let d = await openSettings(w);
    const box = d.locator('[data-note-colour="session"]');
    const reset = d.locator('[data-note-colour-reset="session"]');
    // any colour other than the default turns Reset on; read the default's
    // neighbour off the picker rather than write a colour into the test
    const other = await box.evaluate((el) => {
      const v = (el as HTMLInputElement).value;
      return v.toLowerCase() === '#000000' ? '#ffffff' : '#000000';
    });
    await box.fill(other);
    await expect(reset).toBeEnabled();
    await reset.focus();
    await w.keyboard.press('Enter');
    await expect(reset).toBeDisabled();
    // to that row's colour box, which is what Reset was about
    await expect(box).toBeFocused();
    await w.keyboard.press('Escape');
    await expect(settings(w)).toBeHidden();

    // ── any section: a focused button greyed out by the page ───────────────
    d = await openSettings(w);
    await plantFocusedButton(w);
    await w.evaluate(() => {
      (document.querySelector('[data-e2e-planted]') as HTMLButtonElement).disabled = true;
    });
    // Chromium takes focus off it; the window puts it back inside
    await expect
      .poll(() => w.evaluate(() => !document.activeElement?.hasAttribute('data-e2e-planted')))
      .toBe(true);
    await expect.poll(() => focusInside(w)).toBe(true);
    await w.keyboard.press('Escape');
    await expect(settings(w)).toBeHidden();

    // ── removed outright ───────────────────────────────────────────────────
    d = await openSettings(w);
    await plantFocusedButton(w);
    await w.evaluate(() => document.querySelector('[data-e2e-planted]')!.remove());
    await expect.poll(() => focusInside(w)).toBe(true);
    await w.keyboard.press('Escape');
    await expect(settings(w)).toBeHidden();

    // ── Escape pressed straight away, before anything has settled ──────────
    d = await openSettings(w);
    await plantFocusedButton(w);
    await w.evaluate(() => {
      const b = document.querySelector('[data-e2e-planted]') as HTMLButtonElement;
      b.disabled = true;
    });
    await w.keyboard.press('Escape');
    await expect(settings(w)).toBeHidden();
    await expect(d).toBeHidden();
  });
});
