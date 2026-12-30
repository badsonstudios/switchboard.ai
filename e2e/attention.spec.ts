// P2-E9-03: the attention queue and its jump hotkey, driven through the REAL
// hook listener — the test plays the CLI's part (Notification / Stop POSTs
// with each session's own token), exactly as approval.spec.ts does for holds.
// No mock sits between the state machine and the queue.
import { test, expect, Page } from '@playwright/test';
import path from 'path';
import {
  answerHeldPermissions,
  launchApp,
  LaunchedApp,
  tempProjectFolder,
  hookPoster,
  eventKinds,
  expectQueue,
  permissionHolder,
} from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const activeTab = (w: Page) => w.locator('.dv-active-tab');

test.describe('attention queue (E9-03)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  /**
   * Three sessions in three different folders (so none auto-group and rail
   * order is plain creation order), each driven into a DIFFERENT attention
   * state. Creation order is deliberately not priority order — that is what
   * makes the ordering assertions mean something.
   */
  async function threeWaitingSessions(): Promise<{
    w: Page;
    post: (title: string, body: Record<string, unknown>) => Promise<string>;
    titles: { done: string; permission: string; input: string };
  }> {
    const folders = [tempProjectFolder(), tempProjectFolder(), tempProjectFolder()];
    a = await launchApp({ seedFolder: folders[0] });
    const w = a.window;
    const names = folders.map((f) => path.basename(f));
    await expect(w.getByText(names[0]).first()).toBeVisible({ timeout: 25_000 });

    for (const folder of folders.slice(1)) {
      await a.app.evaluate(({ dialog }, dir) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [dir] });
      }, folder);
      await w.getByRole('button', { name: '+ session' }).click();
      await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    }

    const post = await hookPoster(a, 3);

    // creation order 0,1,2 -> priority order 1,2,0. If the queue ever falls
    // back to rail order or arrival order, these assertions break.
    const titles = { done: names[0], permission: names[1], input: names[2] };
    await post(titles.done, { hook_event_name: 'Stop' });
    // A REAL held request (#952): `PreToolUse` is no longer registered, and a
    // permission `Notification` is dropped before it can move a badge (#313).
    // `!perm` is what a permission IS on this transport. Assertions unchanged.
    await permissionHolder(a)(titles.permission);
    await post(titles.input, {
      hook_event_name: 'Notification',
      message: 'Claude needs input to continue',
    });
    await expectQueue(w, 3);
    return { w, post, titles };
  }

  test('the first of the queue is by priority, not by arrival, and the status bar counts all three', async () => {
    const { w } = await threeWaitingSessions();
    expect((await eventKinds(w)).sort()).toEqual(['done', 'needs-input', 'needs-permission']);
    // what is first is what colours the count: the approval, filed second of the three
    await expectQueue(w, 3, 'needs-permission');
    await expect(w.getByTestId('status-attention')).toContainText('3 waiting');
  });

  test('three sessions in different states clear in priority order under repeated Ctrl+Space', async () => {
    const { w, titles } = await threeWaitingSessions();
    // focus something that is NOT first in the queue, so the first press has
    // to actually move
    // (The needs-input one, not the finished one: GOING to a finished session
    // is looking at it, which takes it off the queue, #1219. This test is
    // about the walk reaching it LAST.)
    await w.keyboard.press(`${MOD}+3`);
    await expect(activeTab(w)).toContainText(titles.input);

    await w.keyboard.press(`${MOD}+Space`);
    await expect(activeTab(w)).toContainText(titles.permission);

    await w.keyboard.press(`${MOD}+Space`);
    await expect(activeTab(w)).toContainText(titles.input);

    await w.keyboard.press(`${MOD}+Space`);
    await expect(activeTab(w)).toContainText(titles.done);
    // ...and the walk wraps rather than dead-ending
    await w.keyboard.press(`${MOD}+Space`);
    await expect(activeTab(w)).toContainText(titles.permission);
  });

  test('an answered item leaves the queue', async () => {
    const { w, post, titles } = await threeWaitingSessions();
    // The human ANSWERS the permission. Until #1258 this line posted a
    // `UserPromptSubmit` hook and called that answering it: a hook walked a
    // session with a request still held back to `working`, and the item left.
    // That was the bug, in a test's clothes; a held request leaves when it is
    // answered and at no other time.
    expect(await answerHeldPermissions(a)).toBe(1);
    // the fake then finishes that turn, so wait for it before sending the
    // session back to work, which is not an attention state: the feed drops
    // its item
    await expect
      .poll(async () => (await eventKinds(w)).filter((k) => k === 'done').length, { timeout: 15_000 })
      .toBe(2);
    await post(titles.permission, { hook_event_name: 'UserPromptSubmit' });
    await expectQueue(w, 2, 'needs-input');
    expect((await eventKinds(w)).sort()).toEqual(['done', 'needs-input']);

    // and the hotkey now goes to what is actually still waiting
    await w.keyboard.press(`${MOD}+1`);
    await expect(activeTab(w)).toContainText(titles.done);
    await w.keyboard.press(`${MOD}+Space`);
    await expect(activeTab(w)).toContainText(titles.input);
  });

  test('Ctrl+Space is a no-op when nothing is waiting', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const title = path.basename(folder);
    await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
    await expectQueue(w, 0);

    await w.keyboard.press(`${MOD}+Space`);
    // nothing moved, nothing broke, and no page error was thrown
    await expect(activeTab(w)).toContainText(title);
    await expectQueue(w, 0);
  });

  // "the RENDERER never claims Ctrl+Space in a terminal (the hard rule)" stood
  // here. It drove the terminal branch of `classifyTarget` — the one branch no
  // scope can override — by putting focus inside an xterm and pressing the
  // chord over CDP, which never reaches `before-input-event` and so exercised
  // the renderer path alone.
  //
  // No xterm is mounted anywhere since #873, so that branch has no reachable
  // surface and cannot be staged. The branch is still live code; what is gone
  // is the end-to-end proof that it stands down. The text-input half of the
  // same rule is still covered by the composer test below.

  test('the composer owns Ctrl+Space too — a text input keeps its keys', async () => {
    const { w, titles } = await threeWaitingSessions();
    await w.keyboard.press(`${MOD}+1`);
    await expect(activeTab(w)).toContainText(titles.done);

    const composer = w.getByPlaceholder(/^Message .+…$/);
    await composer.click();
    await w.keyboard.press(`${MOD}+Space`);
    await expect(activeTab(w)).toContainText(titles.done); // did not jump
    expect(await w.evaluate(() => document.activeElement?.tagName)).toBe('TEXTAREA');
  });
});
