// A web address the AI wrote in code type, clicked, in the real app (#1665).
//
// An agent says "the preview is at `http://localhost:5173`" all the time. What
// only the real app can show: that the click on that code span crosses the
// preload bridge, the IPC broker and main's own scheme check and arrives at
// `shell.openExternal`; that the arrow keys reach it and Enter opens it; and
// that a command holding an address does not become a link. WHICH strings
// count is the table in `markdown-links.web-address.test.ts`.
//
// `shell.openExternal` is REPLACED in main rather than allowed to run, as in
// `feed.spec.ts`'s link test: the real one launches the machine's browser.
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

test.describe('a web address in code type is clickable (#1665)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('a click and the arrow walk’s Enter both reach the browser seam; a command does not', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const title = path.basename(folder);
    await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
    const opened = await recordOpens(a);

    await streamPrompter(a)(
      title,
      'WEBADDR run `curl http://localhost:4000/` and the preview is at `http://localhost:5173/`'
    );
    const feed = w.getByRole('region', { name: /^Conversation/ });
    const reply = w.locator('[data-feed-block="assistant"]').filter({ hasText: 'WEBADDR' });
    await expect(reply).toBeVisible({ timeout: 60_000 });

    // exactly one link: the address on its own, still in code type
    const link = reply.locator('a[data-feed-web-address]');
    await expect(link).toHaveCount(1, { timeout: 20_000 });
    await expect(link).toHaveText('http://localhost:5173/');
    await expect(link.locator('code')).toHaveText('http://localhost:5173/');
    await expect(link).toHaveAttribute('title', 'Open http://localhost:5173/ in your browser');
    // the conversation stays one tab stop
    await expect(link).toHaveAttribute('tabindex', '-1');
    // the command is words
    await expect(reply.locator('code', { hasText: 'curl http://localhost:4000/' })).toHaveCount(1);
    await expect(reply.locator('a', { hasText: 'curl' })).toHaveCount(0);

    // 1. a click opens it in the browser, and the app does not navigate
    const before = w.url();
    await link.click();
    await expect.poll(opened, { timeout: 5_000 }).toEqual(['http://localhost:5173/']);
    expect(w.url()).toBe(before);

    // 2. the arrows reach it: Up from the region enters at the bottom, which
    //    is this reply's only stop; Enter opens it, once
    await feed.focus();
    await w.keyboard.press('ArrowUp');
    await expect(link).toBeFocused();
    await w.keyboard.press('Enter');
    await expect.poll(opened, { timeout: 5_000 }).toEqual(['http://localhost:5173/', 'http://localhost:5173/']);
    // and not a third time (that it opens exactly once per Enter is pinned
    // in `feed-blocks.web-address.test.tsx`; this is the real app agreeing)
    expect(await opened()).toHaveLength(2);
    expect(w.url()).toBe(before);
  });

  // A popout is a second document (dockview adopts the group's DOM into
  // another window): the link and its handler must work over there too.
  test('it still opens from a popped-out card', async () => {
    test.skip(process.platform === 'linux', 'popout opens a 2nd OS window — unreliable under headless xvfb');
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await expect(w.locator('nav [draggable="true"]')).toHaveCount(1, { timeout: 25_000 });
    const opened = await recordOpens(a);

    await streamPrompter(a)(path.basename(folder), 'POPADDR the preview is at `https://localhost:5174/`');
    await expect(w.locator('a[data-feed-web-address]')).toHaveCount(1, { timeout: 30_000 });

    await w.getByTitle('Pop out into its own window').click();
    await expect
      .poll(() => a.app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 15_000 })
      .toBe(1);
    const popout = a.app.windows().find((p) => p.url().includes('popout.html'))!;
    await popout.waitForLoadState('domcontentloaded');

    const link = popout.locator('a[data-feed-web-address]');
    await expect(link).toHaveCount(1, { timeout: 15_000 });
    await link.click();
    await expect.poll(opened, { timeout: 5_000 }).toEqual(['https://localhost:5174/']);

    // hand the second OS window back before teardown rather than leaving it
    // to the tree-kill: a live popout has outlived cleanup on CI before
    await popout.evaluate(() => window.close());
  });
});
