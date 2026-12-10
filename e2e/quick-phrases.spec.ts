// Quick phrases (#1712): a button under the prompt box that sends a saved
// phrase in one click, and the list in Settings.
//
// Against the stand-in CLI (`SWITCHBOARD_FAKE_PROVIDER=stream`), which answers
// every ordinary prompt with `FAKE-REPLY: <prompt>`: no real turns, nothing
// spent. What only the real app can show: a pick reaches the session as an
// ordinary user turn and is answered; the draft in the box is still there
// afterwards; a pick while a turn is running goes in like a typed send; the
// keyboard path end to end; a Settings edit reaching the menu with no restart
// and surviving one; "Edit phrases…" landing on the list over a remembered
// scroll position; and the whole thing in a popped-out window, which is a
// second document (skipped on Linux CI like every popout spec).
import { test, expect, Page, Locator } from '@playwright/test';
import path from 'path';
import {
  launchApp,
  LaunchedApp,
  openSettings,
  closeSettings,
  expectSaved,
  uiValue,
  skipPopoutOnLinux,
  tempProjectFolder,
} from './fixtures/app';

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const DEFAULTS = [
  'continue',
  'yes, go ahead',
  "keep going until it's done",
  'run the tests and fix anything that fails',
  'explain what you just did in plain English',
  'commit this',
];

const composer = (w: Page): Locator => w.getByPlaceholder(/^Message .+…$/);
const phrasesButton = (w: Page): Locator => w.getByTestId('composer-quick-phrases');
const menu = (w: Page): Locator => w.getByTestId('quick-phrases-menu');
const menuRows = (w: Page): Locator => menu(w).getByRole('menuitem');
const userTurn = (w: Page, text: string): Locator =>
  w.locator('[data-feed-block="user"]').filter({ hasText: text });

/** what the Settings rows hold, in order */
const fieldValues = (d: Locator): Promise<string[]> =>
  d.locator('[data-quick-phrase-input]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));

async function send(w: Page, text: string): Promise<void> {
  await composer(w).click();
  await composer(w).fill(text);
  await composer(w).press('Enter');
}

async function sessionUp(folder: string): Promise<LaunchedApp> {
  const a = await launchApp({ seedFolder: folder, env: DIRECT });
  await expect(a.window.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
  await expect(phrasesButton(a.window)).toBeEnabled({ timeout: 25_000 });
  return a;
}

test.describe('quick phrases (#1712)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('a pick is sent as an ordinary turn, the draft stays, and it sits left of the meter', async () => {
    a = await sessionUp(tempProjectFolder());
    const w = a.window;

    // LEFT OF THE CONTEXT METER, nothing between them
    const meter = w.getByTestId('composer-context');
    await expect(meter).toBeVisible({ timeout: 20_000 });
    const place = await w.evaluate(() => {
      const b = document.querySelector<HTMLElement>('[data-testid="composer-quick-phrases"]')!;
      const m = document.querySelector<HTMLElement>('[data-testid="composer-context"]')!;
      return {
        adjacent: m.previousElementSibling === b.parentElement,
        leftOf: b.getBoundingClientRect().right <= m.getBoundingClientRect().left + 1,
      };
    });
    expect(place).toEqual({ adjacent: true, leftOf: true });

    // a half-typed draft, NOT sent
    await composer(w).click();
    await composer(w).fill('half a thought about the');

    await phrasesButton(w).click();
    await expect(menuRows(w)).toHaveText([...DEFAULTS, 'Edit phrases…']);
    await menuRows(w).filter({ hasText: /^continue$/ }).click();
    await expect(menu(w)).toHaveCount(0);

    // the session got an ordinary user message, and answered it
    await expect(w.getByText('FAKE-REPLY: continue', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(userTurn(w, 'continue')).toHaveCount(1);
    // ...and the draft is exactly where it was
    await expect(composer(w)).toHaveValue('half a thought about the');
    await expect(w.getByText('FAKE-REPLY: half a thought about the')).toHaveCount(0);
  });

  test('picked while a turn is running, it goes in the way a typed send does', async () => {
    a = await sessionUp(tempProjectFolder());
    const w = a.window;
    await send(w, '!hang');
    await expect(w.getByText('working on it', { exact: true })).toBeVisible({ timeout: 30_000 });
    await composer(w).fill('still typing');

    await expect(phrasesButton(w)).toBeEnabled();
    await phrasesButton(w).click();
    await menuRows(w).filter({ hasText: /^yes, go ahead$/ }).click();
    await expect(userTurn(w, 'yes, go ahead')).toHaveCount(1, { timeout: 30_000 });
    await expect(composer(w)).toHaveValue('still typing');
  });

  test('the keyboard: open, arrow, Enter sends; Escape shuts it and gives the button back', async () => {
    a = await sessionUp(tempProjectFolder());
    const w = a.window;
    await phrasesButton(w).focus();
    await w.keyboard.press('Enter');
    await expect(menu(w)).toBeVisible();
    await expect(menuRows(w).first()).toBeFocused();
    await w.keyboard.press('ArrowDown');
    await expect(menuRows(w).nth(1)).toBeFocused();
    await w.keyboard.press('Enter');
    await expect(menu(w)).toHaveCount(0);
    // the keyboard is back in the prompt box, as after a typed send
    await expect(composer(w)).toBeFocused();
    await expect(w.getByText('FAKE-REPLY: yes, go ahead', { exact: true })).toBeVisible({ timeout: 30_000 });

    await phrasesButton(w).focus();
    await w.keyboard.press('Enter');
    await expect(menuRows(w).first()).toBeFocused();
    await w.keyboard.press('Escape');
    await expect(menu(w)).toHaveCount(0);
    await expect(phrasesButton(w)).toBeFocused();
  });

  test('greyed, saying why, once the session has ended', async () => {
    a = await sessionUp(tempProjectFolder());
    const w = a.window;
    await send(w, '!exit 0');
    await expect(phrasesButton(w)).toBeDisabled({ timeout: 30_000 });
    await expect(phrasesButton(w).locator('xpath=..')).toHaveAttribute('title', /session has ended/);
  });

  test('Edit phrases… opens Settings on the list; edits show at once and survive a restart', async () => {
    a = await sessionUp(tempProjectFolder());
    let w = a.window;
    const home = a.home;

    // LEAVE SETTINGS SCROLLED somewhere else first. #1711 reopens where you
    // left it; the link must land on the list instead, which is neither that
    // place nor the top of the Sessions tab (asserted below: `want` > 0)
    let d = await openSettings(w);
    await d.locator('[data-settings-tab="appearance"]').click();
    const scrolled = await d.locator('[data-settings-body]').evaluate((el) => {
      el.scrollTo(0, el.scrollHeight);
      return el.scrollTop;
    });
    expect(scrolled).toBeGreaterThan(0);
    await w.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    await closeSettings(w);

    await phrasesButton(w).click();
    await menuRows(w).filter({ hasText: 'Edit phrases…' }).click();
    d = w.getByRole('dialog', { name: 'Settings' });
    await expect(d).toBeVisible({ timeout: 15_000 });
    await expect(d.locator('[data-settings-tab="sessions"]')).toHaveAttribute('aria-selected', 'true');
    const item = d.locator('[data-settings-item="quick-phrases"]');
    await expect(item).toBeVisible();
    // scrolled TO the list: its top 8px under the top of the scroller, or as
    // close as the scroller can get
    const at = await d.locator('[data-settings-body]').evaluate((el) => {
      const it = el.querySelector<HTMLElement>('[data-settings-item="quick-phrases"]')!;
      const offset = it.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
      return { top: el.scrollTop, want: Math.min(Math.max(0, offset - 8), el.scrollHeight - el.clientHeight) };
    });
    // not the top of the tab, or this would pass with the link ignored
    expect(at.want).toBeGreaterThan(0);
    expect(Math.abs(at.top - at.want)).toBeLessThanOrEqual(1);
    await expect(item.locator('[data-quick-phrase-input]').first()).toBeInViewport();

    // add, move up, edit, delete
    await item.locator('[data-quick-phrases-new]').fill('ship it');
    await item.locator('[data-quick-phrases-new]').press('Enter');
    await item.locator(`[data-quick-phrase-row="${DEFAULTS.length}"] [data-quick-phrase-up]`).click();
    const first = item.locator('[data-quick-phrase-row="0"] [data-quick-phrase-input]');
    await first.fill('continue, carefully');
    await first.press('Enter');
    await item.locator('[data-quick-phrase-row="1"] [data-quick-phrase-delete]').click();
    const want = [
      'continue, carefully',
      "keep going until it's done",
      'run the tests and fix anything that fails',
      'explain what you just did in plain English',
      'ship it',
      'commit this',
    ];
    await closeSettings(w);

    // the menu has it, no restart
    await phrasesButton(w).click();
    await expect(menuRows(w)).toHaveText([...want, 'Edit phrases…']);
    await w.keyboard.press('Escape');

    // ...and so does the next launch
    await expectSaved(home, (ws) => JSON.stringify(uiValue(ws, 'quickPhrases')) === JSON.stringify(want), 'the edited phrases');
    await a.close();
    a = await launchApp({ home, env: DIRECT });
    w = a.window;
    d = await openSettings(w);
    await d.locator('[data-settings-tab="sessions"]').click();
    await expect.poll(() => fieldValues(d)).toEqual(want);

    // Restore defaults puts the six back
    await d.getByRole('button', { name: 'Restore defaults' }).click();
    await expect.poll(() => fieldValues(d)).toEqual(DEFAULTS);
  });

  test('in a popped-out window: the menu opens there and a pick is sent from there', async () => {
    skipPopoutOnLinux();
    const folder = tempProjectFolder();
    a = await sessionUp(folder);
    const w = a.window;
    await w.getByTitle('Pop out into its own window').click();
    await expect.poll(() => a.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = a.app.windows().find((p) => p !== w)!;
    await popout.waitForLoadState('domcontentloaded');
    await expect(phrasesButton(popout)).toBeEnabled({ timeout: 25_000 });

    await composer(popout).fill('draft in the popout');
    await phrasesButton(popout).click();
    // in the POPOUT's document, not the main window's
    await expect(menu(popout)).toBeVisible();
    await expect(menu(w)).toHaveCount(0);
    await expect(menuRows(popout).first()).toBeFocused();
    await menuRows(popout).filter({ hasText: /^continue$/ }).click();
    await expect(popout.getByText('FAKE-REPLY: continue', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(composer(popout)).toHaveValue('draft in the popout');

    // Edit phrases… opens Settings, which lives in the main window
    await phrasesButton(popout).click();
    await menuRows(popout).filter({ hasText: 'Edit phrases…' }).click();
    await expect(w.getByRole('dialog', { name: 'Settings' })).toBeVisible({ timeout: 15_000 });
    await expect(w.locator('[data-settings-item="quick-phrases"]')).toBeVisible();
  });
});
