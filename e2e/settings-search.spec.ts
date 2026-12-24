// The search box in Settings (issue 2191).
//
// What only the real app can show: the keys arrive where they should (Ctrl+F
// is also the app's own find), the setting it takes you to is really on
// screen, the content under the results keeps its scroll place, and all of it
// fits in the smallest window. The matching, and that every setting can be
// found, are unit tests (`settings-index.test.ts`,
// `settings-search-guard.test.tsx`).
import { test, expect, type Locator } from '@playwright/test';
import { launchApp, LaunchedApp, openSettings } from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const item = (d: Locator, id: string): Locator => d.locator(`[data-settings-item="${id}"]`);
const result = (d: Locator, id: string): Locator => d.locator(`[data-settings-result="${id}"]`);

test.describe('the search box in Settings (issue 2191)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('by keyboard only: find a setting on another tab by another word for it; clear; nothing typed is lost', async () => {
    a = await launchApp();
    const w = a.window;
    const d = await openSettings(w);
    const box = d.getByRole('combobox', { name: 'Search settings' });
    const body = d.locator('[data-settings-body]');

    // ── something typed and not saved, on the PM sessions tab ──────────────
    await w.keyboard.press(`${MOD}+f`);
    await expect(box).toBeFocused();
    // not the app's own find bar, which has the same key
    await expect(w.getByTestId('find-bar')).toHaveCount(0);
    await w.keyboard.type('playbook');
    await expect(result(d, 'pm-playbook')).toHaveAttribute('aria-selected', 'true');
    await w.keyboard.press('Enter');
    const playbook = d.locator('[data-pm-text="playbook"]');
    await expect(playbook).toBeFocused();
    await expect(playbook).toBeInViewport();
    await expect(playbook).not.toHaveValue('');
    await w.keyboard.press(`${MOD}+End`);
    await w.keyboard.type(' My own line.');
    await expect(playbook).toHaveValue(/ My own line\.\s*$/);
    const at = await body.evaluate((el) => el.scrollTop);
    expect(at).toBeGreaterThan(0);

    // ── a look, and back: Escape brings the tab back where it was ──────────
    await w.keyboard.press(`${MOD}+f`);
    await w.keyboard.type('beep');
    await expect(result(d, 'needs-you-sound')).toBeVisible();
    await expect(d.locator('[data-settings-found]')).toHaveText('1 setting found');
    await expect(playbook).toBeHidden();
    await expect(d.getByRole('tab', { name: 'PM sessions' })).toBeVisible();
    await w.keyboard.press('Escape');
    await expect(d).toBeVisible();
    await expect(box).toHaveValue('');
    await expect(playbook).toBeVisible();
    expect(Math.abs((await body.evaluate((el) => el.scrollTop)) - at)).toBeLessThanOrEqual(1);

    // ── "beep" is the needs-you sound, on Notifications ────────────────────
    // the mark is gone in under a second: note it when it comes
    await w.evaluate(() => {
      const el = document.querySelector('[data-settings-item="needs-you-sound"]')!;
      new MutationObserver(() => {
        const how = el.getAttribute('data-landed');
        if (how) (window as unknown as { landed?: string }).landed = `${how} ${getComputedStyle(el, '::after').boxShadow !== 'none'}`;
      }).observe(el, { attributes: true });
    });
    await w.emulateMedia({ reducedMotion: 'reduce' });
    await w.keyboard.type('beep');
    await w.keyboard.press('Enter');
    await expect(d.getByRole('tab', { name: 'Notifications' })).toHaveAttribute('aria-selected', 'true');
    await expect(item(d, 'needs-you-sound')).toBeInViewport({ ratio: 1 });
    await expect(d.locator('[data-settings-field="needs-you-sound"]')).toBeFocused();
    await expect
      .poll(() => w.evaluate(() => (window as unknown as { landed?: string }).landed))
      .toBe('static true');
    await expect(item(d, 'needs-you-sound')).not.toHaveAttribute('data-landed');
    await w.emulateMedia({ reducedMotion: null });

    // ── the arrows: from the box, the second result ────────────────────────
    await w.keyboard.press(`${MOD}+f`);
    await w.keyboard.type('worktree');
    const second = d.locator('[data-settings-result]').nth(1);
    const name = (await second.getAttribute('data-settings-result'))!;
    await w.keyboard.press('ArrowDown');
    await expect(second).toHaveAttribute('aria-selected', 'true');
    await expect(box).toBeFocused();
    await w.keyboard.press('Enter');
    const there = d.locator(`[data-settings-item="${name}"], [data-settings-part="${name}"]`);
    await expect(there).toBeInViewport();
    await expect.poll(() => there.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    // ── the typed line is still there, and one Escape closes ───────────────
    await w.keyboard.press(`${MOD}+f`);
    await w.keyboard.type('playbook');
    await w.keyboard.press('Enter');
    await expect(playbook).toBeFocused();
    await expect(playbook).toHaveValue(/ My own line\.\s*$/);
    await w.keyboard.press('Escape');
    await expect(d).toBeHidden();
  });

  test('the Enter that goes to a setting does not press what it finds there, however long it is held', async () => {
    a = await launchApp();
    const w = a.window;
    const d = await openSettings(w);
    const pressed = (id: string): Locator => item(d, id).locator('[aria-pressed="true"]');
    const nordic = item(d, 'theme').getByRole('button', { name: 'nordic', exact: true });
    await nordic.click();
    await expect(pressed('theme')).toHaveText('nordic');

    await w.keyboard.press(`${MOD}+f`);
    await w.keyboard.type('dark mode');
    await expect(result(d, 'theme')).toHaveAttribute('aria-selected', 'true');
    // down again without up is what the keyboard sends while a key is held
    await w.keyboard.down('Enter');
    const system = item(d, 'theme').getByRole('button', { name: 'system', exact: true });
    await expect(system).toBeFocused();
    for (let i = 0; i < 5; i++) await w.keyboard.down('Enter');
    await expect(pressed('theme')).toHaveText('nordic');
    await w.keyboard.up('Enter');
    await expect(system).toBeFocused();
    await expect(pressed('theme')).toHaveText('nordic');
    // let go: the next one is the button's
    await w.keyboard.press('Enter');
    await expect(pressed('theme')).toHaveText('system');
  });

  test('it fits in the smallest window, also with 10% wider text', async () => {
    a = await launchApp();
    const w = a.window;
    const least = await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const [width, height] = win.getMinimumSize();
      win.unmaximize();
      win.setSize(width, height);
      return { width, height };
    });
    expect(least.width).toBeGreaterThan(0);
    await expect.poll(() => w.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(least.width);
    const d = await openSettings(w);
    const box = d.getByRole('combobox', { name: 'Search settings' });
    for (const wider of [false, true]) {
      if (wider) {
        const width = (): Promise<number> =>
          d.getByRole('tab', { name: 'Notifications' }).evaluate((el) => {
            const r = document.createRange();
            r.selectNodeContents(el);
            return r.getBoundingClientRect().width;
          });
        const before = await width();
        await w.addStyleTag({ content: '[role="dialog"] * { letter-spacing: 0.06em; }' });
        expect((await width()) / before).toBeGreaterThanOrEqual(1.1);
      }
      // a word with long titles, long places and a list to scroll
      await box.fill('session');
      await expect(result(d, 'pm-worker')).toBeVisible();
      const m = await d.evaluate((el) => {
        const at = (sel: string): DOMRect => el.querySelector(sel)!.getBoundingClientRect();
        const found = el.querySelector('.settings-found')!;
        const win = el.getBoundingClientRect();
        const search = at('[data-settings-search]');
        const name = [...el.querySelectorAll('span')].find((s) => s.textContent === 'Settings')!.getBoundingClientRect();
        const clear = at('[data-settings-search-clear]');
        return {
          inWindow: win.left >= 0 && win.top >= 0 && win.right <= innerWidth && win.bottom <= innerHeight,
          boxInside: search.right <= win.right && clear.right <= search.right,
          boxWidth: search.width,
          apart: search.left - name.right,
          sideways: found.scrollWidth - found.clientWidth,
          scrolls: found.scrollHeight > found.clientHeight,
          height: found.clientHeight,
          // a title and its place are beside each other, never over each other
          overlaps: [...found.querySelectorAll('.settings-found-row')].filter(
            (r) => r.children[0].getBoundingClientRect().right > r.children[1].getBoundingClientRect().left
          ).length,
        };
      });
      expect(m, JSON.stringify(m)).toMatchObject({ inWindow: true, boxInside: true, scrolls: true, overlaps: 0 });
      expect(m.sideways).toBeLessThanOrEqual(0);
      expect(m.apart).toBeGreaterThan(0);
      expect(m.boxWidth).toBeGreaterThan(150);
      expect(m.height).toBeGreaterThan(200);
      await expect(d.getByRole('button', { name: 'Done', exact: true })).toBeInViewport({ ratio: 1 });
      // the last one, by the arrows, is brought into view
      await box.press('ArrowUp');
      await expect(d.locator('[data-settings-result]').last()).toBeInViewport({ ratio: 1 });
      // Tab goes past the list that scrolls: the clear button, the tab, Done
      const stops: string[] = [];
      for (let i = 0; i < 3; i++) {
        await w.keyboard.press('Tab');
        stops.push(
          await w.evaluate(() => {
            const at = document.activeElement!;
            return at.getAttribute('aria-label') ?? at.getAttribute('role') ?? at.textContent ?? '';
          })
        );
      }
      expect(stops).toEqual(['Clear the search', 'tab', 'Done']);
      await d.getByRole('button', { name: 'Clear the search' }).click();
      await expect(box).toBeFocused();
      await expect(box).toHaveValue('');
    }
  });
});
