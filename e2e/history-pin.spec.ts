// Issue 1657: pin the past conversations you keep coming back to.
//
// What only this spec can see. The units pin the store (`store.test.ts`), the
// listing (`history.test.ts`), the channel (`ipc.test.ts`) and the dialog
// against a stubbed bridge (`SessionHistoryDialog.test.tsx`). None of them can
// see the real preload carrying a pin to main, the real workspace file keeping
// it across a restart, a right-click menu drawn in the real window (and in a
// popped-out one, which is a second document), or a pinned row opening a real
// conversation in the card it was picked from.
import { test, expect, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, LaunchedApp, registerTempDir, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';

/** `slugForCwd`, restated — see `session-history.spec.ts` for why it is a copy. */
const slug = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const OLD_TITLE = 'The design thread from last month';
const OLD_ASK = 'what did we decide about the layout grid';
const NEW_TITLE = 'Something newer and less important';

/** Two past conversations in `folder`: an old one worth keeping, and a newer one. */
function seed(home: string, folder: string): void {
  const dir = path.join(home, '.claude', 'projects', slug(folder));
  fs.mkdirSync(dir, { recursive: true });
  const write = (id: string, title: string, ask: string, ageDays: number): void => {
    const file = path.join(dir, `${id}.jsonl`);
    fs.writeFileSync(
      file,
      [
        JSON.stringify({
          type: 'user',
          isSidechain: false,
          cwd: folder,
          message: { role: 'user', content: ask },
          uuid: `u-${id.slice(0, 4)}`,
        }),
        JSON.stringify({ type: 'ai-title', aiTitle: title, sessionId: id }),
      ].join('\n') + '\n'
    );
    const when = new Date(Date.now() - ageDays * 86_400_000);
    fs.utimesSync(file, when, when);
  };
  write('16571657-aaaa-4bbb-8ccc-000000000001', OLD_TITLE, OLD_ASK, 30);
  write('16571657-aaaa-4bbb-8ccc-000000000002', NEW_TITLE, 'a newer question', 1);
}

const listed = (w: Page) => w.locator('[data-history-row]');
const pinnedRows = (w: Page) => w.locator('[data-history-pinned] [data-history-row]');
const byTitle = (w: Page, title: string) => listed(w).filter({ hasText: title });

test.describe('pinned past conversations (issue 1657)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    await a?.cleanup();
    a = undefined;
  });

  test('pin from the row, the keyboard and the menu; kept across a restart; a pinned row opens in the card', async () => {
    test.setTimeout(180_000);
    const folder = tempProjectFolder();
    const home = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-pin-')));
    seed(home, folder);

    a = await launchApp({ seedFolder: folder, home, env: DIRECT });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });

    // ── nothing pinned: the list is as it always was, newest first ──
    await w.locator('[data-testid="card-history"]').first().click();
    await expect(byTitle(w, OLD_TITLE)).toHaveCount(1, { timeout: 15_000 });
    await expect(w.locator('[data-history-pinned]')).toHaveCount(0);
    const titles = async (): Promise<string[]> =>
      (await listed(w).allTextContents()).filter((t) => t.includes(OLD_TITLE) || t.includes(NEW_TITLE));
    expect((await titles())[0]).toContain(NEW_TITLE);

    // ── the hover button pins the old one, and it moves to the top under Pinned ──
    const old = byTitle(w, OLD_TITLE);
    await old.hover();
    await old.locator('[data-history-pin]').click();
    await expect(pinnedRows(w)).toHaveCount(1);
    await expect(pinnedRows(w).first()).toContainText(OLD_TITLE);
    await expect(w.locator('[data-history-section="pinned"]')).toHaveText('Pinned');
    // a click on the pin is not a pick: the window is still open
    await expect(w.locator('[data-history-dialog]')).toBeVisible();

    // ── it is main's: close and reopen, still pinned ──
    await w.keyboard.press('Escape');
    await expect(w.locator('[data-history-dialog]')).toHaveCount(0);
    await w.locator('[data-testid="card-history"]').first().click();
    await expect(pinnedRows(w)).toHaveCount(1, { timeout: 15_000 });
    await expect(pinnedRows(w).first()).toContainText(OLD_TITLE);

    // ── the search box filters the Pinned section too ──
    const search = w.locator('[data-history-search]');
    await search.fill('newer and less');
    await expect(w.locator('[data-history-pinned]')).toHaveCount(0);
    await search.fill('');
    await expect(pinnedRows(w)).toHaveCount(1);

    // ── the right-click menu pins the other one ──
    await byTitle(w, NEW_TITLE).click({ button: 'right' });
    const menu = w.getByTestId('history-row-menu');
    await expect(menu).toBeVisible();
    await menu.locator('[data-group-menu-item="pin"]').click();
    await expect(menu).toHaveCount(0);
    await expect(pinnedRows(w)).toHaveCount(2);
    // pinned in order: the one pinned first stays on top
    await expect(pinnedRows(w).first()).toContainText(OLD_TITLE);
    await expect(search).toBeFocused();

    // ── Ctrl+P unpins the highlighted row: the highlight went with the row just pinned ──
    await expect(pinnedRows(w).nth(1)).toContainText(NEW_TITLE);
    await expect(pinnedRows(w).nth(1)).toHaveAttribute('aria-selected', 'true');
    await w.keyboard.press('Control+p');
    await expect(pinnedRows(w)).toHaveCount(1);
    await expect(pinnedRows(w).first()).toContainText(OLD_TITLE);

    // ── a restart keeps it ──
    await w.keyboard.press('Escape');
    await w.waitForTimeout(900); // the store's debounced save
    const first = a;
    await first.close();
    a = await launchApp({ home: first.home, env: DIRECT });
    const w2 = a.window;
    await expect(w2.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    await w2.locator('[data-testid="card-history"]').first().click();
    await expect(pinnedRows(w2)).toHaveCount(1, { timeout: 15_000 });
    await expect(pinnedRows(w2).first()).toContainText(OLD_TITLE);

    // ── and a pinned row opens exactly as any row does: in this card ──
    await pinnedRows(w2).first().click();
    await expect(w2.locator('[data-history-dialog]')).toHaveCount(0, { timeout: 15_000 });
    await expect(w2.getByText(OLD_ASK).first()).toBeVisible({ timeout: 25_000 });
  });

  test('popped out: the pin button, the menu and Ctrl+P work in the popout window', async () => {
    // a second OS window, hence the Linux skip every popout spec takes
    skipPopoutOnLinux();
    test.setTimeout(180_000);
    const folder = tempProjectFolder();
    const home = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-pin-pop-')));
    seed(home, folder);
    a = await launchApp({ seedFolder: folder, home, env: DIRECT });
    const w = a.window;
    const app = a.app;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    await w.getByTitle('Pop out into its own window').filter({ visible: true }).click();
    // BY URL, not by "the other one" (session.spec.ts's rule)
    await expect
      .poll(() => app.windows().filter((p) => p.url().includes('popout.html')).length, { timeout: 15_000 })
      .toBe(1);
    const popout = app.windows().find((p) => p.url().includes('popout.html'))!;
    await popout.waitForLoadState('domcontentloaded');

    await popout.getByTestId('card-history').filter({ visible: true }).click();
    await expect(byTitle(popout, OLD_TITLE)).toHaveCount(1, { timeout: 15_000 });

    // the menu is drawn in the POPOUT's document, where the right-click was
    await byTitle(popout, OLD_TITLE).click({ button: 'right' });
    const menu = popout.getByTestId('history-row-menu');
    await expect(menu).toBeVisible();
    await expect(w.getByTestId('history-row-menu')).toHaveCount(0);
    await menu.locator('[data-group-menu-item="pin"]').click();
    await expect(pinnedRows(popout)).toHaveCount(1);
    await expect(popout.locator('[data-history-search]')).toBeFocused();

    // Ctrl+P on the highlighted row (the pinned one, now at the top) unpins it
    await popout.keyboard.press('Control+p');
    await expect(popout.locator('[data-history-pinned]')).toHaveCount(0);

    // the hover button pins it again
    const old = byTitle(popout, OLD_TITLE);
    await old.hover();
    await old.locator('[data-history-pin]').click();
    await expect(pinnedRows(popout)).toHaveCount(1);
    await expect(popout.locator('[data-history-dialog]')).toBeVisible();

    await popout.keyboard.press('Escape');
    // close it the way the popout specs do, before teardown
    await popout.evaluate(() => window.close());
  });
});
