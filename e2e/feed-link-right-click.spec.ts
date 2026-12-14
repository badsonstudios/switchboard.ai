// A RIGHT-click on a web link opens nothing; a middle-click opens it (#1936).
//
// Measured in this app before the fix: Chromium sends a right-click on a link
// as mousedown, mouseup, AUXCLICK and contextmenu, each with button 2. The
// reply's link handler listens to `auxclick` so that a middle-click opens the
// link (#527), and it did not look at the button, so a right-click on a web
// link in a reply, or in a plan on the approval bar, opened the browser. Only
// the real app shows what Chromium actually dispatches; the button rule's own
// table is in `markdown-links.test.ts`.
//
// HOW "OPENS NOTHING" IS PROVED WITHOUT A WAIT: every click here reaches main
// over the same channel, in order, so a right-click that opened would be
// recorded BEFORE the middle-click that follows it. Each step right-clicks one
// link and then middle-clicks a DIFFERENT one, waits for the second to arrive,
// and asserts it is the only thing that did.
//
// `shell.openExternal` is REPLACED in main, as in `feed-web-address.spec.ts`:
// the real one launches the machine's browser.
import { test, expect } from '@playwright/test';
import path from 'path';
import { launchApp, LaunchedApp, streamPrompter, tempProjectFolder } from './fixtures/app';

/** Replace main's `shell.openExternal` with a recorder; answer what it was asked. */
async function recordOpens(a: LaunchedApp): Promise<() => Promise<string[]>> {
  await a.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] };
    g.__opened = [];
    // `defineProperty`, not assignment: electron's module objects use getters
    // for their members, and a plain assignment is silently dropped on one.
    Object.defineProperty(shell, 'openExternal', {
      configurable: true,
      value: (url: string): Promise<void> => {
        g.__opened.push(url);
        return Promise.resolve();
      },
    });
  });
  return () => a.app.evaluate(() => (globalThis as unknown as { __opened?: string[] }).__opened ?? []);
}

const DOCS = 'https://example.com/right-click-docs';
const PREVIEW = 'http://localhost:5173/';

test.describe('a right-click on a web link opens nothing (#1936)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('in a reply: a markdown link and a web address in code type', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const title = path.basename(folder);
    await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
    const opened = await recordOpens(a);

    await streamPrompter(a)(title, `RIGHTCLICK see [the docs](${DOCS}) and the preview at \`${PREVIEW}\``);
    const reply = w.locator('[data-feed-block="assistant"]').filter({ hasText: 'RIGHTCLICK' });
    await expect(reply).toBeVisible({ timeout: 60_000 });
    const docs = reply.locator('a', { hasText: 'the docs' });
    await expect(docs).toHaveAttribute('href', DOCS, { timeout: 20_000 });
    const preview = reply.locator('a[data-feed-web-address]');
    await expect(preview).toHaveCount(1, { timeout: 20_000 });
    const before = w.url();

    // 1. right-click the markdown link, then middle-click the address
    await docs.click({ button: 'right' });
    await preview.click({ button: 'middle' });
    await expect.poll(opened, { timeout: 5_000 }).toEqual([PREVIEW]);

    // 2. the other way round: right-click the address, middle-click the link
    await preview.click({ button: 'right' });
    await docs.click({ button: 'middle' });
    await expect.poll(opened, { timeout: 5_000 }).toEqual([PREVIEW, DOCS]);
    expect(w.url()).toBe(before);
  });

  // The plan on the approval bar is rendered markdown with the reply's own
  // link handler (#1658), so it had the same hole.
  test('in a plan on the approval bar', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    const opened = await recordOpens(a);

    const PLAN_A = 'https://example.com/plan-a';
    const PLAN_B = 'https://example.com/plan-b';
    const box = w.getByPlaceholder(/^Message .+…$/);
    await box.click();
    await box.fill(`!permplan read [one](${PLAN_A}) and [two](${PLAN_B})`);
    await box.press('Enter');
    await expect(w.getByText('Approve this plan?')).toBeVisible({ timeout: 30_000 });
    const plan = w.locator('[data-approval-plan]');
    const one = plan.locator('a', { hasText: 'one' });
    const two = plan.locator('a', { hasText: 'two' });
    await expect(one).toHaveAttribute('href', PLAN_A);
    await expect(two).toHaveAttribute('href', PLAN_B);

    await one.click({ button: 'right' });
    await two.click({ button: 'middle' });
    await expect.poll(opened, { timeout: 5_000 }).toEqual([PLAN_B]);
  });
});
