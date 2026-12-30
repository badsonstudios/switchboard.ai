// Help ▸ Report a problem… — the two things only a real window can show.
//
// The unit test pins which tokens the Send button asks for; it cannot see
// whether they RESOLVE. The owner's report was exactly that gap: the button
// asked for `--accent`, which is only defined inside a session card, so at the
// root it painted a transparent box with near-black text and read as disabled.
// jsdom has no cascade and no layout, so the fill and the field widths are
// measured here, on the built app.
//
// The second test presses Send, for the zip only, and with `shell` stood in for:
// the real one opens the OS file manager, a window this suite has no business
// opening.
import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, tempProjectFolder } from './fixtures/app';

test.describe('Report a problem', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('Send report is a filled primary button, and the form does not scroll sideways', async () => {
    test.setTimeout(90_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });

    await w.keyboard.press('Control+Shift+P');
    await w.keyboard.type('Report a problem');
    await w.keyboard.press('Enter');
    const dialog = w.locator('[data-report-dialog]');
    await expect(dialog).toBeVisible({ timeout: 10_000 });

    await w.locator('[data-report-field="subject"]').fill('a subject');
    const send = w.locator('[data-report-submit]');
    await expect(send).toBeEnabled();

    // The fill must RESOLVE — an undefined custom property computes to
    // transparent, which is the bug — and it must differ from Cancel's, or the
    // primary action does not look like one.
    const fills = await w.evaluate(() => {
      const bg = (el: Element | null): string => (el ? getComputedStyle(el).backgroundColor : '');
      const submit = document.querySelector('[data-report-submit]');
      const cancel = document.querySelector('[data-report-cancel]');
      return { submit: bg(submit), cancel: bg(cancel) };
    });
    expect(fills.submit).not.toBe('rgba(0, 0, 0, 0)');
    expect(fills.submit).not.toBe('transparent');
    expect(fills.submit).not.toBe(fills.cancel);

    // No sideways scroll: fields at 100% width without border-box were 18px
    // wider than the dialog.
    const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await w.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('a report that is being sent: a click beside the box does nothing, Escape takes it back and says so', async () => {
    test.setTimeout(90_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });

    // Every zip waits at its last step until it is let go.
    type Stash = typeof globalThis & { __sbShown: string[]; __sbZips: (() => void)[] };
    await a.app.evaluate(({ shell }) => {
      const stash = globalThis as Stash;
      stash.__sbShown = [];
      stash.__sbZips = [];
      shell.showItemInFolder = (p) => void stash.__sbShown.push(p);
      shell.openExternal = (url) => Promise.resolve(void stash.__sbShown.push(url));
      const nodeFs = process.getBuiltinModule('fs');
      const real = nodeFs.createWriteStream;
      nodeFs.createWriteStream = ((...args: Parameters<typeof real>) => {
        const ws = real(...args);
        if (!String(args[0]).endsWith('.zip')) return ws;
        const end = ws.end.bind(ws);
        ws.end = (() => {
          stash.__sbZips.push(() => end());
          return ws;
        }) as typeof ws.end;
        return ws;
      });
    });
    const held = (): Promise<number> => a.app.evaluate(() => (globalThis as Stash).__sbZips.length);
    const log = await a.app.evaluate(({ app }) => app.getPath('logs'));
    const logged = (msg: string): number =>
      fs.readFileSync(path.join(log, 'switchboard.log'), 'utf8').split(`"msg":"${msg}"`).length - 1;

    const openBox = async (): Promise<void> => {
      await w.keyboard.press('Control+Shift+P');
      await w.keyboard.type('Report a problem');
      await w.keyboard.press('Enter');
      await expect(dialog).toBeVisible({ timeout: 10_000 });
    };
    const dialog = w.locator('[data-report-dialog]');
    const subject = w.locator('[data-report-field="subject"]');
    const words = w.locator('[data-report-field="description"]');
    const send = w.locator('[data-report-submit]');
    const notice = w.locator('[data-shell-notice="report-taken-back"]');

    await openBox();
    await subject.fill('it hangs');
    await words.fill('after lunch');
    await w.locator('[data-report-destination="zip"]').check();
    await send.click();
    await expect.poll(held, { timeout: 20_000 }).toBe(1);

    await w.mouse.click(5, 300); // beside the box
    await expect(dialog).toBeVisible();
    await expect(send).toBeDisabled(); // still being sent

    await w.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await a.app.evaluate(() => (globalThis as Stash).__sbZips[0]());
    await expect(notice).toContainText('Nothing was sent.');
    expect(await a.app.evaluate(() => (globalThis as Stash).__sbShown)).toEqual([]);
    expect(logged('report cancelled, nothing was sent')).toBe(1);

    // the words are still there, and the old news is gone
    await openBox();
    await expect(subject).toHaveValue('it hangs');
    await expect(words).toHaveValue('after lunch');
    await expect(notice).toHaveCount(0);

    // quitting does not wait for a report, and the log says that it was not sent
    await send.click();
    await expect.poll(held, { timeout: 20_000 }).toBe(2);
    await a.close();
    expect(logged('the app was closed while a report was being sent, it was not sent')).toBe(1);
    expect(logged('report cancelled, nothing was sent')).toBe(1);
  });
});
