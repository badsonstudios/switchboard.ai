// "Copy conversation ID" and "Copy resume command" on a session's menu (#1694),
// in the real app.
//
// The units pin the line per shell and per AI, read it back in real shells
// (`resume-command.test.ts`, `resume-command.shells.test.ts`), and hold the
// items to one answer in the list, the strip and the tab
// (`session-menu-parity.test.tsx`). What only the real app can show: that main
// publishes the conversation the CLI really wrote, only once it has written
// one, and that picking each item puts that text on the system clipboard.
import { test, expect, Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, readWorkspaceFile, streamPrompter, tempProjectFolder } from './fixtures/app';

const row = (w: Page, title: string) => w.locator('nav .rail-row').filter({ hasText: title });
const tab = (w: Page, title: string) =>
  w.locator('.dv-tabs-container .dv-tab').filter({ hasText: title }).locator('.identity-tab');
const menuItem = (w: Page, name: string) => w.getByRole('menuitem', { name, exact: true });
const COPY_ID = 'Copy conversation ID';
const COPY_RESUME = 'Copy resume command';

interface Card {
  cardId: string;
  title: string;
  folder: string;
  conversation?: { id: string; resumeCommand?: string };
}

async function card(w: Page, title: string): Promise<Card | undefined> {
  const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Card[];
  return cards.find((c) => c.title === title);
}

test.describe('copying the conversation (#1694)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  test('greyed before the first message; then the id and the resume line reach the clipboard', async () => {
    test.setTimeout(180_000);
    const folder = tempProjectFolder();
    const name = path.basename(folder);
    a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    await expect(row(w, name)).toBeVisible({ timeout: 25_000 });

    // 1. NOTHING TO COPY YET: no message, so no conversation on disk
    await row(w, name).click({ button: 'right' });
    for (const label of [COPY_ID, COPY_RESUME]) {
      await expect(menuItem(w, label)).toHaveAttribute('aria-disabled', 'true');
      await expect(menuItem(w, label)).toHaveAttribute('title', /no conversation yet/i);
    }
    await w.keyboard.press('Escape');
    await expect(menuItem(w, COPY_ID)).toHaveCount(0);

    // 2. one turn, and the menu offers the conversation the CLI wrote — read off
    //    the MENU, so a list that was never refreshed after the transcript
    //    appeared would fail here, not pass on main's answer alone
    await streamPrompter(a)(name, 'hello');
    await expect(async () => {
      await row(w, name).click({ button: 'right' });
      try {
        await expect(menuItem(w, COPY_ID)).toHaveAttribute('aria-disabled', 'false', { timeout: 1_000 });
      } finally {
        await w.keyboard.press('Escape');
        await expect(menuItem(w, COPY_ID)).toHaveCount(0);
      }
    }).toPass({ timeout: 30_000 });
    const c = (await card(w, name))!;
    const id = c.conversation!.id;
    // ...which is the conversation the card resumes: the id on its saved record
    // (the workspace file is written a moment later, so wait for it)
    await expect(() => {
      expect(readWorkspaceFile(a!.home).sessions?.find((s) => s.id === c.cardId)?.nativeSessionId).toBe(id);
    }).toPass({ timeout: 20_000 });

    // 3. Copy conversation ID, from the row in the list
    await a.app.evaluate(({ clipboard }) => clipboard.writeText('before'));
    await row(w, name).click({ button: 'right' });
    await expect(menuItem(w, COPY_ID)).toHaveAttribute('aria-disabled', 'false');
    await menuItem(w, COPY_ID).click();
    await expect(menuItem(w, COPY_ID)).toHaveCount(0);
    await expect.poll(() => a!.app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 10_000 }).toBe(id);

    // 4. Copy resume command: the card's folder, then Claude's own flag. The
    //    shell is the OS's: PowerShell on Windows, POSIX elsewhere. The
    //    expectation is written out here rather than asked of the builder.
    // (a temp folder: no quote of either kind to double, so it is written as is)
    expect(c.folder).not.toMatch(/['‘’‚‛]/);
    const expected =
      process.platform === 'win32'
        ? `Set-Location -LiteralPath '${c.folder}'; if ($?) { claude --resume ${id} }`
        : `cd '${c.folder}' && claude --resume ${id}`;
    await a.app.evaluate(({ clipboard }) => clipboard.writeText('before'));
    await row(w, name).click({ button: 'right' });
    await menuItem(w, COPY_RESUME).click();
    await expect
      .poll(() => a!.app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 10_000 })
      .toBe(expected);

    // 5. ...and the same from the session's tab, by the keyboard
    await a.app.evaluate(({ clipboard }) => clipboard.writeText('before'));
    await tab(w, name).click({ button: 'right' });
    await expect(menuItem(w, COPY_ID)).toBeVisible();
    await menuItem(w, COPY_ID).focus();
    await w.keyboard.press('Enter');
    await expect.poll(() => a!.app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 10_000 }).toBe(id);
  });

  test('a folder named with an & : on Windows the command is withheld and says why; the id still copies', async () => {
    test.setTimeout(180_000);
    // `&` splits a line pasted into cmd.exe, so on Windows the PowerShell line
    // is not offered for this folder at all. On a Mac or Linux it is quoted.
    const folder = path.join(tempProjectFolder(), 'R&D app');
    fs.mkdirSync(folder);
    const name = path.basename(folder);
    a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    await expect(row(w, name)).toBeVisible({ timeout: 25_000 });
    await streamPrompter(a)(name, 'hello');
    // wait until the menu offers the conversation, read off the menu itself
    await expect(async () => {
      await row(w, name).click({ button: 'right' });
      try {
        await expect(menuItem(w, COPY_ID)).toHaveAttribute('aria-disabled', 'false', { timeout: 1_000 });
      } finally {
        await w.keyboard.press('Escape');
        await expect(menuItem(w, COPY_ID)).toHaveCount(0);
      }
    }).toPass({ timeout: 30_000 });
    const c = (await card(w, name))!;
    const id = c.conversation!.id;

    await a.app.evaluate(({ clipboard }) => clipboard.writeText('before'));
    await row(w, name).click({ button: 'right' });
    if (process.platform === 'win32') {
      await expect(menuItem(w, COPY_RESUME)).toHaveAttribute('aria-disabled', 'true');
      await expect(menuItem(w, COPY_RESUME)).toHaveAttribute(
        'title',
        "This folder’s name has a character that isn’t safe to paste into every Windows terminal. Use Copy conversation ID instead."
      );
      // a click on it does nothing; the menu stays, the clipboard is untouched
      await menuItem(w, COPY_RESUME).click({ force: true });
      expect(await a.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('before');
    } else {
      await menuItem(w, COPY_RESUME).click();
      await expect
        .poll(() => a!.app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 10_000 })
        .toBe(`cd '${c.folder}' && claude --resume ${id}`);
      await row(w, name).click({ button: 'right' });
    }
    // the id copies either way
    await menuItem(w, COPY_ID).click();
    await expect.poll(() => a!.app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 10_000 }).toBe(id);
  });
});
