// Another session's name in an AI reply is a link to it, in the real app (issue 1693).
//
// What only the real app can show: that the live session list reaches the
// reply pass, that the reply's OWN session is left alone, and that a click
// goes through the app's real focus action and brings the other card forward.
// What is found and what a link carries is `lib/feed-session-links.test.ts`;
// click, Enter, hover and a popped-out window are
// `extensibility/feed-blocks.session-links.test.tsx`.
//
// The fake provider answers `FAKE-REPLY: <your prompt>`, and a reply is
// rendered as markdown, so a prompt naming a session in code type produces a
// reply naming it in code type. No `@` in the prompt: the composer would
// resolve that as a mention at send, which is `mention.spec.ts`'s subject.
//
// ONE COMPOSER IS ON SCREEN (as in `mention.spec.ts`): the two cards share a
// tab group and the visible one is the card created last, Beta.
import { test, expect, type Page } from '@playwright/test';
import path from 'path';
import { launchApp, LaunchedApp, pollAsync, sessionStatuses, tempProjectFolder } from './fixtures/app';

const composer = (w: Page) => w.getByPlaceholder(/^Message .+…$/);

test.describe("a session's name in a reply is a link to it (issue 1693)", () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('a reply naming Alpha: Alpha is a link, Beta (the reply’s own) and an unknown name are not; a click brings Alpha forward', async () => {
    test.setTimeout(150_000);
    const folderA = tempProjectFolder();
    const folderB = tempProjectFolder();
    a = await launchApp({ seedFolder: folderA, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    const alpha = path.basename(folderA);
    const beta = path.basename(folderB);
    await expect(w.getByText(alpha).first()).toBeVisible({ timeout: 25_000 });
    // CI's window: about 1008 wide and the shortest of the runners
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1008, 700);
    });
    await a.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [dir] });
    }, folderB);
    await w.getByRole('button', { name: '+ session' }).click();
    await expect(w.getByText(beta).first()).toBeVisible({ timeout: 25_000 });
    await pollAsync(async () => {
      const s = await sessionStatuses(a);
      return s.get(alpha) === 'idle' && s.get(beta) === 'idle' ? true : null;
    }, 'both sessions to be up and idle');

    // Beta's composer is the one on screen (self-checking: if it were Alpha's,
    // the Alpha link below would be the reply's own session and not be drawn)
    await expect(composer(w)).toHaveAttribute('placeholder', `Message ${beta}…`);
    const unknown = `nobody-${Date.now()}`;
    await composer(w).click();
    await composer(w).fill(`SESSIONS waiting in \`${alpha}\`, see "${alpha}" (session); not \`${beta}\` or \`${unknown}\`.`);
    await composer(w).press('Enter');
    const reply = w.locator('[data-feed-block="assistant"]').filter({ hasText: 'FAKE-REPLY: SESSIONS' });
    await expect(reply).toBeVisible({ timeout: 60_000 });

    // both spellings of Alpha are links; Beta's own name and the unknown one are words
    const links = reply.locator('[data-feed-session]');
    await expect(links).toHaveCount(2, { timeout: 15_000 });
    await expect(links.nth(0)).toHaveText(alpha);
    await expect(links.nth(1)).toHaveText(alpha);
    await expect(links.nth(0)).toHaveAttribute('data-feed-session-state', 'open');
    await expect(links.nth(0)).toHaveAttribute('role', 'link');
    // the conversation stays one tab stop
    await expect(links.nth(0)).toHaveAttribute('tabindex', '-1');
    // the hover: its name, its state, its folder
    await links.nth(0).hover();
    await expect(links.nth(0)).toHaveAttribute('title', new RegExp(`^Go to ${alpha} \\(.+\\)\\. Folder: .+${alpha}$`));
    await expect(reply).toContainText(beta);
    await expect(reply).toContainText(unknown);

    await links.nth(0).click();
    // Alpha's card came forward: its composer is the one on screen now, and
    // Beta's conversation (the reply) is not
    await expect(composer(w)).toHaveAttribute('placeholder', `Message ${alpha}…`, { timeout: 15_000 });
    await expect(reply).toHaveCount(0);
  });
});
