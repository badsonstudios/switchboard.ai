// Files a session SENDS you (issue 2358), in the real app.
//
// Claude Code's `SendUserFile` answers "1 file delivered to user" and carries
// only a path, so until this nothing showed in the session window.
//
// What only the real app can show: that a picture from OUTSIDE the session's
// folder is really drawn (the call, main's list, the handle, the picture scheme
// and the content security policy all agreeing), that a press opens that one
// file and no other, and that all of it is there again after a restart, when
// the conversation is read back from the file on disk.
//
// The fake CLI's `!send a|b` is such a call; `!sendfail a` is one it refused.
import { test, expect, Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, readWorkspaceFile, skipPopoutOnLinux, tempProjectFolder } from './fixtures/app';
import { FAKE_SESSION_ID } from '../src/main/providers/fake-stream-ids';
import { fakeFlatPng } from '../src/main/providers/fake-stream-protocol';

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const composer = (w: Page) => w.getByPlaceholder(/^Message .+…$/);

async function send(w: Page, text: string, answer: string): Promise<void> {
  await composer(w).click();
  await composer(w).fill(text);
  await composer(w).press('Enter');
  await expect(w.getByText(answer).first()).toBeAttached({ timeout: 60_000 });
}
const drawnWidth = (w: Page, name: string) => () =>
  w.locator(`[data-sent-files] img[alt="${name}"]`).evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth);

test.describe('files a session sends you (issue 2358)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('a picture is drawn, another file is a card that opens, a deleted one says so; the same after a restart', async () => {
    test.setTimeout(240_000);
    const folder = tempProjectFolder();
    // NOT the session's folder, and not inside it
    const temp = fs.realpathSync.native(tempProjectFolder());
    const shot = path.join(temp, 'screen.png');
    const notes = path.join(temp, 'notes.md');
    const doomed = path.join(temp, 'doomed.png');
    fs.writeFileSync(shot, Buffer.from(fakeFlatPng(1600, 800), 'base64'));
    fs.writeFileSync(notes, '# SENT_NOTES\n\nwhat the notes say\n');
    // a drawing with a shape and no size, which is how most are written
    const plan = path.join(temp, 'plan.svg');
    fs.writeFileSync(
      plan,
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><rect width="400" height="200" fill="#dde3ee"/></svg>'
    );
    fs.writeFileSync(doomed, Buffer.from(fakeFlatPng(40, 20), 'base64'));

    const first = await launchApp({ seedFolder: folder, env: DIRECT });
    a = first;
    const w = first.window;
    await expect(composer(w)).toBeVisible({ timeout: 25_000 });
    await send(w, `!send ${shot}|${notes}|${doomed}|${plan}`, 'SEND_PROSE');

    const check = async (page: Page): Promise<void> => {
      const list = page.locator('[data-sent-files="4"]');
      await expect(list).toHaveCount(1, { timeout: 60_000 });
      // in a box of its own and in no group, with the caption
      await expect(page.locator('[data-feed-box="sent-files"]')).toContainText('FAKE_CAPTION of what was sent');
      // THE PICTURE, without a press: drawn by main under the caps, twice as
      // dense, and never by its path
      await expect.poll(drawnWidth(page, 'screen.png'), { timeout: 30_000 }).toBe(1280);
      const img = list.locator('img[alt="screen.png"]');
      expect(await img.getAttribute('src')).toMatch(/^sb-doc-image:\/\/sent\/\?id=[0-9a-f-]{36}$/);
      const box = (await img.boundingBox())!;
      expect(box.width).toBeGreaterThan(100);
      expect(box.width).toBeLessThanOrEqual(641);
      expect(Math.abs(box.width / box.height - 2)).toBeLessThan(0.05);
      // THE DRAWING has room too: no size of its own must not mean no size at all
      await expect.poll(drawnWidth(page, 'plan.svg'), { timeout: 30_000 }).toBeGreaterThan(0);
      const drawing = (await list.locator('img[alt="plan.svg"]').boundingBox())!;
      expect(drawing.width).toBeGreaterThan(100);
      expect(Math.abs(drawing.width / drawing.height - 2)).toBeLessThan(0.05);
      // THE OTHER FILE is a card
      await expect(list.getByRole('button', { name: 'Open notes.md' })).toContainText('notes.md');
    };
    await check(w);
    await expect.poll(drawnWidth(w, 'doomed.png'), { timeout: 30_000 }).toBe(40);

    // ── A PRESS ON THE PICTURE hands that file to the system's viewer ────────
    await first.app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __opened: string[] };
      g.__opened = [];
      shell.openPath = (p: string) => {
        g.__opened.push(p);
        return Promise.resolve('');
      };
    });
    await w.getByRole('button', { name: 'Open screen.png at full size' }).click();
    await expect
      .poll(() => first.app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened), { timeout: 15_000 })
      .toEqual([shot]);

    // ── THE FILE BESIDE IT was not sent, and is not readable ─────────────────
    const beside = path.join(temp, 'beside.md');
    fs.writeFileSync(beside, 'never sent');
    const read = (file: string) =>
      w.evaluate(async (p) => {
        const files = (window as unknown as { switchboard: { files: { read(p: string): Promise<{ ok: boolean }> } } })
          .switchboard.files;
        return (await files.read(p)).ok;
      }, file);
    expect(await read(beside)).toBe(false);
    // ...and nor is the sent one until it is opened
    expect(await read(notes)).toBe(false);

    // ── A FILE THAT GOES LATER: pressed, it says so ──────────────────────────
    fs.unlinkSync(doomed);
    await w.getByRole('button', { name: 'Open doomed.png at full size' }).click();
    const gone = w.locator('[data-sent-file-gone="gone"]');
    await expect(gone).toContainText('This file is no longer there.', { timeout: 15_000 });
    await expect(gone).toContainText('doomed.png');

    // ── A RESTART: read back from the saved conversation ─────────────────────
    await expect(() => {
      expect(readWorkspaceFile(first.home).sessions?.[0]?.nativeSessionId).toBe(FAKE_SESSION_ID);
    }).toPass({ timeout: 20_000 });
    await first.close();
    a = await launchApp({ home: first.home, env: DIRECT });
    const again = a.window;
    await check(again);
    await expect(again.locator('[data-sent-file-gone="gone"]')).toContainText('doomed.png', { timeout: 30_000 });
    // no broken picture anywhere
    expect(
      await again
        .locator('[data-sent-files] img')
        .evaluateAll((all) => (all as HTMLImageElement[]).filter((i) => i.complete && i.naturalWidth === 0).length)
    ).toBe(0);

    // ── THE CARD OPENS IN THE VIEWER ─────────────────────────────────────────
    await again.getByRole('button', { name: 'Open notes.md' }).click();
    await expect(again.getByRole('heading', { name: 'SENT_NOTES' })).toBeVisible({ timeout: 30_000 });
  });

  test('a call that was refused shows no file, and stays the plain row it was', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    await expect(composer(w)).toBeVisible({ timeout: 25_000 });
    await send(w, `!sendfail ${path.join(folder, 'nothing.png')}`, 'SENDFAIL_PROSE');
    const row = w.locator('[data-feed-box="tool"]').filter({ hasText: 'SendUserFile' });
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    await expect(row.locator('[data-feed-failed]')).toHaveCount(1);
    await expect(w.locator('[data-sent-files]')).toHaveCount(0);
  });

  test('a popped-out session shows it and opens it', async () => {
    skipPopoutOnLinux();
    test.setTimeout(150_000);
    const folder = tempProjectFolder();
    const temp = fs.realpathSync.native(tempProjectFolder());
    fs.writeFileSync(path.join(temp, 'screen.png'), Buffer.from(fakeFlatPng(40, 20), 'base64'));
    fs.writeFileSync(path.join(temp, 'notes.md'), '# SENT_NOTES\n');
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    await expect(composer(w)).toBeVisible({ timeout: 25_000 });
    await w.getByTitle('Pop out into its own window').click();
    await expect.poll(() => a.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = a.app.windows().find((p) => p !== w)!;
    await popout.waitForLoadState('domcontentloaded');
    await expect(composer(popout)).toBeVisible({ timeout: 25_000 });
    await send(popout, `!send ${path.join(temp, 'screen.png')}|${path.join(temp, 'notes.md')}`, 'SEND_PROSE');
    await expect.poll(drawnWidth(popout, 'screen.png'), { timeout: 30_000 }).toBe(40);
    await popout.getByRole('button', { name: 'Open notes.md' }).click();
    await expect
      .poll(
        async () =>
          (await w.getByRole('heading', { name: 'SENT_NOTES' }).count()) +
          (await popout.getByRole('heading', { name: 'SENT_NOTES' }).count()),
        { timeout: 30_000 }
      )
      .toBe(1);
  });
});
