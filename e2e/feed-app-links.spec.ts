// A link to another app in a reply, clicked, in the real app (#1658).
//
// `vscode://…`, `obsidian://…`: the first click ASKS, showing the full link,
// with Open / Always open <kind> links / Cancel, and nothing opens until the
// user answers. What only the real app can show: that the href survives the
// real sanitizer, that the question comes from main across the preload bridge
// and the broker, that Cancel and the first click open NOTHING at the OS seam,
// that Always is remembered by main and listed in Settings, and that removing
// it there makes the next link ask again. The rule's table is in
// `shared/app-links.test.ts`; main's in `main/app-links.test.ts`.
//
// `shell.openExternal` is REPLACED in main, as in `feed-web-address.spec.ts`:
// a real one would launch an app on the machine running the tests.
import { test, expect } from '@playwright/test';
import path from 'path';
import { closeSettings, launchApp, LaunchedApp, openSettingsTab, streamPrompter, tempProjectFolder } from './fixtures/app';

/** Replace main's `shell.openExternal` with a recorder; answer what it was asked. */
async function recordOpens(a: LaunchedApp): Promise<() => Promise<string[]>> {
  await a.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] };
    g.__opened = [];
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

const LINK = 'vscode://file/C:/repo/src/app-links-e2e.ts:12';

test.describe('a link to another app asks first (#1658)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('the first click asks and opens nothing; Cancel opens nothing; Open once; Always; Settings takes it back', async () => {
    test.setTimeout(150_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const title = path.basename(folder);
    await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
    const opened = await recordOpens(a);

    await streamPrompter(a)(title, `APPLINK open [the file](${LINK}) or [this](ms-msdt://id/PCWDiagnostic)`);
    const reply = w.locator('[data-feed-block="assistant"]').filter({ hasText: 'APPLINK' });
    await expect(reply).toBeVisible({ timeout: 60_000 });
    const link = reply.locator('a', { hasText: 'the file' });
    await expect(link).toHaveAttribute('href', LINK, { timeout: 20_000 });
    // the hard-denied one is not a link to anything: the sanitizer took its href
    await expect(reply.locator('a', { hasText: 'this' })).not.toHaveAttribute('href', /.*/);

    const prompt = w.getByRole('dialog', { name: 'Open this link in another app?' });
    const before = w.url();

    // 1. the first click ASKS, shows the full link, and opens nothing
    await link.click();
    await expect(prompt).toBeVisible({ timeout: 10_000 });
    await expect(prompt.locator('[data-app-link-url]')).toHaveText(LINK);
    await expect(prompt.getByRole('button', { name: 'Always open vscode links' })).toBeVisible();
    // one modal, and it is this one (one-modal.spec's rule)
    await expect(w.locator('[aria-modal="true"]')).toHaveCount(1);
    await expect(prompt.getByRole('button', { name: 'Cancel' })).toBeFocused();
    expect(await opened()).toEqual([]);
    expect(w.url()).toBe(before);

    // 2. Cancel opens nothing
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(prompt).toHaveCount(0);
    expect(await opened()).toEqual([]);

    // 3. Open opens exactly the shown string, once, and remembers nothing
    await link.click();
    await expect(prompt).toBeVisible({ timeout: 10_000 });
    await prompt.getByRole('button', { name: 'Open', exact: true }).click();
    await expect.poll(opened, { timeout: 5_000 }).toEqual([LINK]);
    await link.click();
    await expect(prompt).toBeVisible({ timeout: 10_000 });

    // 4. Always: opened now, and the next one opens without asking
    await prompt.getByRole('button', { name: 'Always open vscode links' }).click();
    await expect.poll(opened, { timeout: 5_000 }).toEqual([LINK, LINK]);
    await link.click();
    await expect.poll(opened, { timeout: 5_000 }).toEqual([LINK, LINK, LINK]);
    await expect(prompt).toHaveCount(0);

    // 5. the hard-denied link does nothing at all: no prompt, no open
    await reply.locator('a', { hasText: 'this' }).click();
    await expect(prompt).toHaveCount(0);
    expect(await opened()).toHaveLength(3);
    expect(w.url()).toBe(before);

    // 6. Settings ▸ General lists the kind; Remove takes it back
    const settings = await openSettingsTab(w, 'general');
    const kind = settings.locator('[data-app-link-kind="vscode"]');
    await kind.scrollIntoViewIfNeeded();
    await expect(kind).toBeVisible();
    await settings.getByRole('button', { name: 'Stop opening vscode links without asking' }).click();
    await expect(kind).toHaveCount(0);
    await expect(settings.getByText('None yet. A link to another app asks before it opens.')).toBeVisible();
    await closeSettings(w);

    // 7. …and the next link of that kind asks again
    await link.click();
    await expect(prompt).toBeVisible({ timeout: 10_000 });
    await w.keyboard.press('Escape');
    await expect(prompt).toHaveCount(0);
    expect(await opened()).toHaveLength(3);
  });
});
