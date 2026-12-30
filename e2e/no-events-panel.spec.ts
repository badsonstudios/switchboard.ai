// The Events panel on the right edge is gone (issue 2334), and nothing it said
// went with it.
//
// Where each of its rows is said now is tested where the thing itself can be
// raised: a returned review in `dispatch.spec.ts`, a session going in circles in
// `repeated-failure.spec.ts`, what quiet hours held in `quiet-hours.spec.ts`, a
// monitor that is back in `reconnect.spec.ts`, an update in `update.spec.ts`, an
// incident in `service-health.spec.ts`. Here: that the panel, its key and its
// command are nowhere, that what an older version saved about it does no harm,
// that a crash can still be put away, and that a conversation the app changed
// is said although its card is not in front.
import { test, expect, type Page } from '@playwright/test';
import path from 'path';
import {
  expectQueue,
  expectSaved,
  launchApp,
  type LaunchedApp,
  type PersistedUi,
  readWorkspaceFile,
  streamPrompter,
  tempProjectFolder,
  writeWorkspaceFile,
} from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

/** nothing of the panel, by its handles and by its name on a control */
async function noPanel(w: Page): Promise<void> {
  await expect(w.locator('[data-testid^="events-"], .events-tab, .event-row')).toHaveCount(0);
  await expect(w.getByRole('button', { name: /\bevents\b/i })).toHaveCount(0);
}

test.describe('the window without an Events panel (issue 2334)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    await a?.cleanup();
    a = undefined;
  });

  test('no tab, no key and no command, also over a profile that had it open; the cards reach the edge', async () => {
    test.setTimeout(150_000);
    const folder = tempProjectFolder();
    const title = path.basename(folder);
    a = await launchApp({ seedFolder: folder });
    const home = a.home;
    await expect(a.window.locator('nav .rail-row')).toHaveCount(1, { timeout: 25_000 });
    await expectSaved(home, (ws) => !!ws.layout && !!ws.ui, 'a layout and a ui blob');
    await a.close();

    // an older version, a hand-edited file: whatever it says about the panel
    const ws = readWorkspaceFile(home);
    ws.ui = { ...ws.ui, eventsOpen: true, eventsDrawer: { open: true, width: 320 }, eventsFilter: 'needed' } as PersistedUi;
    writeWorkspaceFile(home, ws);

    a = await launchApp({ home });
    const w = a.window;
    const row = w.locator('nav .rail-row', { hasText: title });
    await expect(row).toHaveCount(1, { timeout: 25_000 });
    const box = w.getByPlaceholder(/^Message .+…$/);
    await expect(box).toBeVisible({ timeout: 25_000 });
    await noPanel(w);

    // the workspace has the whole width: between the cards and the window's edge
    // is the margin that is above them too, and nothing stands in it
    const edge = await w.evaluate(() => {
      const pane = document.querySelector('.dv-groupview')!.getBoundingClientRect();
      const there = document.elementFromPoint(window.innerWidth - 3, pane.top + pane.height / 2);
      return { gap: window.innerWidth - pane.right, control: there?.closest('button, aside') !== null };
    });
    expect(edge.gap).toBeLessThan(16);
    expect(edge.control).toBe(false);

    // Ctrl+E is nobody's: from the list it opens nothing and moves nothing,
    // and in the message box it writes nothing
    const before = await w.locator('.dv-active-tab').innerText();
    await row.locator('[data-rail-open]').focus();
    await w.keyboard.press(`${MOD}+E`);
    await noPanel(w);
    await expect(w.getByRole('dialog')).toHaveCount(0);
    expect(await w.locator('.dv-active-tab').innerText()).toBe(before);
    await box.click();
    await box.fill('still here');
    await w.keyboard.press(`${MOD}+E`);
    await expect(box).toHaveValue('still here');
    await noPanel(w);
    await box.fill('');

    await w.keyboard.press(`${MOD}+Shift+P`);
    const find = w.getByPlaceholder('Type a command or a session name…');
    await find.fill('settings');
    await expect(w.getByRole('option').first()).toBeVisible();
    await find.fill('events drawer');
    await expect(w.getByRole('option', { name: /events/i })).toHaveCount(0);
    await w.keyboard.press('Escape');

    // nor with the sessions across the top
    await w.locator('[data-placement="top"]').click();
    await expect(w.locator('[data-strip-pill-title]').first()).toBeVisible({ timeout: 10_000 });
    await noPanel(w);
  });

  test('a changed conversation is said over the workspace until its card was in front, and there until it is read', async () => {
    test.setTimeout(180_000);
    const [front, behind] = [tempProjectFolder(), tempProjectFolder()];
    a = await launchApp({ seedFolder: behind });
    const home = a.home;
    const row = (w: Page, folder: string) => w.locator('nav .rail-row', { hasText: path.basename(folder) });
    await expect(row(a.window, behind)).toHaveCount(1, { timeout: 25_000 });
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, front);
    await a.window.getByRole('button', { name: '+ session' }).click();
    await expect(row(a.window, front)).toHaveCount(1, { timeout: 25_000 });
    const cards = await a.window.evaluate(() => window.switchboard.sessions.cards());
    const card = cards.find((c) => c.title === path.basename(behind))!;
    await expectSaved(home, (ws) => !!ws.layout, 'a layout');
    await a.close();

    // what main writes down when it moves a card to another conversation
    const ws = readWorkspaceFile(home) as Record<string, unknown>;
    ws.historyRepairs = [
      { id: `adopted:${card.cardId}:n1`, kind: 'adopted', cardId: card.cardId, cardTitle: card.title, nativeSessionId: 'n1' },
    ];
    writeWorkspaceFile(home, ws);

    a = await launchApp({ home });
    let w = a.window;
    const banner = (p: Page) => p.locator('[data-shell-notice="history"]');
    const onCard = (p: Page) => p.locator('[data-card-notice="history"]');
    await expect(w.locator('.dv-active-tab')).toContainText(path.basename(front), { timeout: 25_000 });
    await expect(banner(w)).toContainText(card.title, { timeout: 15_000 });
    await expect(banner(w)).toContainText('had lost track of its conversation');
    await expect(onCard(w)).toHaveCount(0);

    // "Open it" goes there; the card says it from here on, the banner no more
    await banner(w).locator('[data-shell-notice-button="history-open"]').click();
    await expect(w.locator('.dv-active-tab')).toContainText(path.basename(behind));
    await expect(onCard(w)).toContainText('had lost track of its conversation');
    await expect(banner(w)).toHaveCount(0);

    // not read yet, so it is there after a restart
    await a.close();
    a = await launchApp({ home });
    w = a.window;
    await row(w, behind).locator('[data-rail-open]').click();
    await expect(onCard(w)).toHaveCount(1, { timeout: 25_000 });
    await onCard(w).locator('[data-notice-got-it="history"]').click();
    await expect(onCard(w)).toHaveCount(0);
    await expect(banner(w)).toHaveCount(0);
    await expectSaved(home, (s) => ((s as { historyRepairs?: unknown[] }).historyRepairs ?? []).length === 0, 'no notice left');
  });

  test('a crash is put away on its own card: out of the counts, and the card still says it ended', async () => {
    const folder = tempProjectFolder();
    const title = path.basename(folder);
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await expect(w.locator('nav .rail-row')).toHaveCount(1, { timeout: 25_000 });
    await streamPrompter(a)(title, '!exit 3');
    const row = w.locator('nav .rail-row');
    await expect(row).toHaveAttribute('data-call', 'crashed', { timeout: 15_000 });
    await expectQueue(w, 1, 'crashed');
    const seen = w.getByTestId('card-crash-seen');
    await seen.focus();
    await w.keyboard.press('Enter');
    await expectQueue(w, 0);
    await expect(seen).toHaveCount(0);
    await expect(row).not.toHaveAttribute('data-call', /./);
    await expect(row).toHaveAttribute('data-session-status', 'crashed');
    await expect(w.getByRole('button', { name: /^Restart/ }).first()).toBeVisible();
  });
});
