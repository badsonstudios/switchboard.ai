// A project folder renamed between two starts of the app (issue 2190) — in the
// real app.
//
// A repo opened as a project, two sessions in it, one conversation each. The
// app is closed, the folder renamed, the app opened again. The card says that
// its folder is gone and offers to choose the new one; picking it asks once
// about the other session, and both go on there with their conversations, in
// the same project. A last restart shows that it was all written down.
//
// Only the real app can show the whole chain: main's refusal, the picker, the
// questions on the card, dockview's own copy of each card's folder, the resume
// from where the conversation is filed, and the project the cards sit in.
import { test, expect, Page, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, streamPrompter } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { openWorktrees, worksIn } from './fixtures/two-projects';
import { pathKey } from '../src/shared/projects';

test.afterAll(async () => teardown());

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
};
const row = (within: Page | Locator, title: string): Locator => {
  const page = 'page' in within ? within.page() : within;
  return within
    .locator('.rail-row')
    .filter({ has: page.locator('[data-rail-title]', { hasText: new RegExp(`^${title}$`) }) });
};

/** What the folder picker answers next, and where it was told to open. */
async function nextPick(a: LaunchedApp, folder: string): Promise<void> {
  await a.app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = ((_win: unknown, opts: { defaultPath?: string }) => {
      (globalThis as { pickedNear?: string }).pickedNear = opts?.defaultPath;
      return Promise.resolve({ canceled: false, filePaths: [d] });
    }) as unknown as typeof dialog.showOpenDialog;
  }, folder);
}
const foldersOf = (a: LaunchedApp): Promise<string[]> =>
  a.window.evaluate(async () => {
    const cards = (await window.switchboard.sessions.cards()) as { folder: string }[];
    return cards.map((c) => c.folder);
  });

test.describe('a session whose folder was renamed (issue 2190)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('[direct] the card offers its new folder, takes the other session along, and both keep their conversations', async () => {
    test.setTimeout(240_000);
    // as the disk spells it: the picker opens in this folder, and says so
    const base = fs.realpathSync.native(tempProjectFolder());
    const old = path.join(base, 'moved-old');
    const now = path.join(base, 'moved-new');
    fs.mkdirSync(old);
    fs.writeFileSync(path.join(old, 'README.md'), '# repo\n');
    git(old, 'init', '-q', '-b', 'main');
    git(old, 'add', '.');
    git(old, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');

    // ── two sessions in the folder, a conversation in each ──
    a = await launchApp({ seedFolder: old, env: DIRECT });
    const first = a;
    let w = first.window;
    await expect(row(w, 'moved-old')).toBeVisible({ timeout: 25_000 });
    await nextPick(first, old);
    await w.getByRole('button', { name: '+ session' }).click();
    await w.getByTestId('busy-folder-dialog').locator('[data-busy-folder-share]').click();
    await expect(row(w, 'moved-old-2')).toBeVisible({ timeout: 25_000 });
    const say = streamPrompter(first);
    await say('moved-old-2', 'said in the second');
    await expect(w.getByText('FAKE-REPLY: said in the second')).toBeVisible({ timeout: 30_000 });
    await row(w, 'moved-old').click();
    await say('moved-old', 'said in the first');
    await expect(w.getByText('FAKE-REPLY: said in the first')).toBeVisible({ timeout: 30_000 });

    // ── and the folder is a project ──
    await w.locator('[data-rail-open-project]').click();
    const dlg = w.getByTestId('open-project-dialog');
    await dlg.locator('[data-open-project-browse]').click();
    await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', {
      timeout: 15_000,
    });
    await dlg.locator('[data-open-project-ok]').click();
    await openWorktrees(w.locator('[data-project-card]'));
    await worksIn(w.locator('[data-project-worktree]'), 2, 'moved-old', 'moved-old-2');
    await w.waitForTimeout(900); // debounced store save
    await first.close();

    // ── renamed while the app was closed ──
    fs.renameSync(old, now);
    a = await launchApp({ home: first.home, env: DIRECT });
    const second = a;
    w = second.window;
    await expect(row(w, 'moved-old')).toBeVisible({ timeout: 25_000 });
    await row(w, 'moved-old').click();
    const overlay = w.getByTestId('card-overlay');
    await expect(overlay).toContainText("Its folder isn't there any more", { timeout: 25_000 });
    await expect(overlay.getByRole('button').first()).toHaveText('Try again');

    // ── its new folder: the picker opens beside the old one, and one question ──
    await nextPick(second, now);
    await overlay.getByTestId('card-choose-folder').click();
    const question = overlay.getByTestId('moved-folder');
    await expect(question).toHaveAttribute('data-moved-folder', 'others', { timeout: 15_000 });
    // the other session, and the project's PM
    await expect(question).toContainText('2 other sessions used this folder. Move them too?');
    await expect(question).toContainText('moved-old-2, PM: moved-old');
    expect(
      pathKey((await second.app.evaluate(() => (globalThis as { pickedNear?: string }).pickedNear)) ?? '')
    ).toBe(pathKey(base));
    await question.getByRole('button', { name: 'Move them too' }).click();

    // ── the same card, there, in its conversation ──
    await expect(w.getByText('FAKE-REPLY: said in the first')).toBeVisible({ timeout: 30_000 });
    await expect(overlay).toHaveCount(0);
    expect((await foldersOf(second)).map(pathKey)).toEqual([now, now, now].map(pathKey));
    await streamPrompter(second)('moved-old', 'still the same one?');
    await expect(w.getByText(/RESUMED-FROM:/)).toBeVisible({ timeout: 30_000 });
    // ── and the other one, which was only taken along ──
    await row(w, 'moved-old-2').click();
    await expect(w.getByText('FAKE-REPLY: said in the second')).toBeVisible({ timeout: 30_000 });
    // ── still one project, and it holds both ──
    await expect(w.locator('[data-project-card]')).toHaveCount(1);
    await openWorktrees(w.locator('[data-project-card]'));
    await worksIn(w.locator('[data-project-worktree]'), 2, 'moved-old', 'moved-old-2');

    // ── all of it was written down ──
    await w.waitForTimeout(900); // debounced store save
    await second.close();
    a = await launchApp({ home: first.home, env: DIRECT });
    w = a.window;
    await openWorktrees(w.locator('[data-project-card]'));
    await worksIn(w.locator('[data-project-worktree]'), 2, 'moved-old', 'moved-old-2');
    await row(w, 'moved-old').click();
    await expect(w.getByText('FAKE-REPLY: said in the first')).toBeVisible({ timeout: 30_000 });
    await expect(w.getByTestId('card-overlay')).toHaveCount(0);
    expect((await foldersOf(a)).map(pathKey)).toEqual([now, now, now].map(pathKey));
  });

  test('[direct] a folder that is another repository is asked about, and Cancel leaves the card as it was', async () => {
    test.setTimeout(180_000);
    const base = tempProjectFolder();
    const make = (name: string): string => {
      const at = path.join(base, name);
      fs.mkdirSync(at);
      fs.writeFileSync(path.join(at, 'README.md'), `# ${name}\n`);
      git(at, 'init', '-q', '-b', 'main');
      git(at, 'add', '.');
      git(at, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', name);
      return at;
    };
    const old = make('asked-old');
    const stranger = make('stranger');
    a = await launchApp({ seedFolder: old, env: DIRECT });
    const first = a;
    await expect(row(first.window, 'asked-old')).toBeVisible({ timeout: 25_000 });
    await streamPrompter(first)('asked-old', 'hello');
    await expect(first.window.getByText('FAKE-REPLY: hello')).toBeVisible({ timeout: 30_000 });
    await first.window.waitForTimeout(900); // debounced store save
    await first.close();
    fs.renameSync(old, path.join(base, 'asked-new'));

    a = await launchApp({ home: first.home, env: DIRECT });
    const overlay = a.window.getByTestId('card-overlay');
    await expect(overlay).toBeVisible({ timeout: 25_000 });
    await nextPick(a, stranger);
    await overlay.getByTestId('card-choose-folder').click();
    const question = overlay.getByTestId('moved-folder');
    await expect(question).toHaveAttribute('data-moved-folder', 'other-project', { timeout: 15_000 });
    await expect(question).toContainText('asked-old');
    await expect(question).toContainText('stranger');
    await question.getByRole('button', { name: 'Cancel' }).click();
    // the keyboard is back where it was, which only a real window can show
    await expect(overlay.getByTestId('card-choose-folder')).toBeFocused();
    expect((await foldersOf(a)).map(pathKey)).toEqual([pathKey(old)]);
    // the folder it is in is an easy slip, and is asked about as well
    await nextPick(a, base);
    await overlay.getByTestId('card-choose-folder').click();
    await expect(question).toContainText("which isn't one", { timeout: 15_000 });
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(overlay.getByTestId('card-choose-folder')).toBeFocused();
  });

  test('[direct] a folder nothing can vouch for waits, and a wrong pick is made good before the start', async () => {
    test.setTimeout(180_000);
    // no repository, so nothing says which folder is the right one
    const base = fs.realpathSync.native(tempProjectFolder());
    const [old, right, wrong] = ['plain-old', 'plain-new', 'plain-wrong'].map((n) => path.join(base, n));
    for (const d of [old, wrong]) fs.mkdirSync(d);
    a = await launchApp({ seedFolder: old, env: DIRECT });
    const first = a;
    await expect(row(first.window, 'plain-old')).toBeVisible({ timeout: 25_000 });
    await streamPrompter(first)('plain-old', 'said before the move');
    await expect(first.window.getByText('FAKE-REPLY: said before the move')).toBeVisible({ timeout: 30_000 });
    await first.window.waitForTimeout(900); // debounced store save
    await first.close();
    fs.renameSync(old, right);

    a = await launchApp({ home: first.home, env: DIRECT });
    const w = a.window;
    const overlay = w.getByTestId('card-overlay');
    await expect(overlay).toBeVisible({ timeout: 25_000 });
    await nextPick(a, wrong);
    await overlay.getByTestId('card-choose-folder').click();
    const box = overlay.getByTestId('moved-folder');
    await expect(box).toHaveAttribute('data-moved-folder', 'done', { timeout: 15_000 });
    await expect(box).toContainText('plain-wrong');
    await nextPick(a, right);
    await box.getByRole('button', { name: 'Choose another folder…' }).click();
    await expect(box).toContainText('plain-new', { timeout: 15_000 });
    expect((await foldersOf(a)).map(pathKey)).toEqual([pathKey(right)]);
    await box.getByRole('button', { name: 'Start the session' }).click();
    await expect(w.getByText('FAKE-REPLY: said before the move')).toBeVisible({ timeout: 30_000 });
    await expect(overlay).toHaveCount(0);
  });
});
