// Issue 1615 — the Changes tab shows what changed INSIDE a git submodule.
//
// Before it, a submodule with edits was one `M sub` row whose diff was blank:
// the superproject's `git status` reports the submodule's pointer and nothing
// from inside it, and `HEAD:sub` is a commit, not a file. Now that row expands
// to the files changed inside, each opening a real diff read from the
// submodule's own repository, plus a note when its commit has moved.
//
// The repositories are built HERE, in this spec's own temp folder, rather than
// in `e2e/fixtures/`: a submodule needs two repositories and a `submodule add`,
// and no other spec wants one. `protocol.file.allow=always` is passed on THIS
// spec's own git commands only (git refuses local-path submodules by default
// since CVE-2022-39253, and Linux CI's git enforces it); the app never sets it.
//
// Sized for CI: the window is put at Windows CI's 1008 x 700 and every layout
// assertion is made against what the window actually got, because Linux CI's
// window is shorter and its fonts about 5% wider.
import { test, expect, Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, LaunchedApp, registerTempDir } from './fixtures/app';

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const ID = ['-c', 'user.email=e2e@switchboard.test', '-c', 'user.name=switchboard e2e', '-c', 'commit.gpgsign=false'];
const FILE_OK = ['-c', 'protocol.file.allow=always'];

/**
 * A superproject with two submodules:
 *  - `libs/core`, checked out, with a commit made inside it (pointer moved),
 *    one tracked file edited and one new file;
 *  - `vendor/un`, NOT checked out, whose recorded commit was changed in the
 *    index — the one way an uninitialised submodule shows up as a change.
 */
function repos(): { superDir: string; moved: { from: string; to: string } } {
  const root = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-1615-')));
  const git = (cwd: string, args: string[]): string =>
    execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const make = (name: string, files: Record<string, string>): string => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    git(dir, ['init', '-b', 'main']);
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
    git(dir, ['add', '.']);
    git(dir, [...ID, 'commit', '-m', 'init']);
    return dir;
  };
  const core = make('core-origin', { 'a.txt': 'alpha\nbeta\n', 'keep.txt': 'kept\n' });
  const un = make('un-origin', { 'u.txt': 'u\n' });
  const superDir = make('project', { 'top.txt': 'top\n' });
  git(superDir, [...FILE_OK, 'submodule', 'add', '-q', core.replace(/\\/g, '/'), 'libs/core']);
  git(superDir, [...FILE_OK, 'submodule', 'add', '-q', un.replace(/\\/g, '/'), 'vendor/un']);
  git(superDir, [...ID, 'commit', '-m', 'add submodules']);

  // inside libs/core: a commit (moves the pointer), then uncommitted edits
  const sub = path.join(superDir, 'libs', 'core');
  const from = git(sub, ['rev-parse', 'HEAD']);
  fs.writeFileSync(path.join(sub, 'keep.txt'), 'kept\ncommitted inside\n');
  git(sub, ['add', 'keep.txt']);
  git(sub, [...ID, 'commit', '-m', 'inner']);
  const to = git(sub, ['rev-parse', 'HEAD']);
  fs.writeFileSync(path.join(sub, 'a.txt'), 'alpha\ngamma from the submodule\n');
  fs.writeFileSync(path.join(sub, 'new-inside.txt'), 'brand new\n');

  // vendor/un: not checked out, with a different commit recorded in the index
  git(superDir, ['submodule', 'deinit', '-q', '-f', 'vendor/un']);
  fs.appendFileSync(path.join(un, 'u.txt'), 'u2\n');
  git(un, [...ID, 'commit', '-am', 'u2']);
  git(superDir, ['update-index', '--cacheinfo', `160000,${git(un, ['rev-parse', 'HEAD'])},vendor/un`]);
  return { superDir, moved: { from, to } };
}

const subRow = (w: Page, p: string) => w.locator(`.scm-submodule[data-path="${p}"] > .scm-row .scm-row-open`).first();
const detail = (w: Page, p: string) => w.locator(`.scm-submodule[data-path="${p}"] [data-testid="scm-submodule-detail"]`).first();

/** Boot on the project at Windows CI's window size, and open the Changes tab. */
async function openAtCiSize(a: LaunchedApp, folder: string): Promise<{ w: Page; width: number }> {
  const w = a.window;
  await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
  await a.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.unmaximize();
    win.setContentSize(1008, 700);
  });
  await expect.poll(() => w.evaluate(() => window.innerWidth), { timeout: 10_000 }).toBeLessThanOrEqual(1008);
  const width = await w.evaluate(() => window.innerWidth);
  await w.locator('[data-testid="view-tabs"] [data-vtab="diff"]').first().click();
  await expect(subRow(w, 'libs/core')).toBeVisible({ timeout: 25_000 });
  return { w, width };
}

test.describe('Changes tab: submodules expand to the changes inside them (issue 1615)', () => {
  let a: LaunchedApp | undefined;

  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  test('a changed submodule opens to its files, its moved pointer, and a real diff from its own repository', async () => {
    const { superDir, moved } = repos();
    a = await launchApp({ seedFolder: superDir, env: DIRECT });
    const { w, width } = await openAtCiSize(a, superDir);

    // closed until asked, and tagged
    await expect(subRow(w, 'libs/core')).toHaveAttribute('aria-expanded', 'false');
    await expect(w.locator('.scm-submodule[data-path="libs/core"] .scm-submodule-tag').first()).toHaveText('submodule');

    await subRow(w, 'libs/core').click();
    await expect(subRow(w, 'libs/core')).toHaveAttribute('aria-expanded', 'true');
    const inside = detail(w, 'libs/core');
    await expect(inside).toHaveAttribute('data-state', 'files', { timeout: 20_000 });
    await expect(inside).toContainText(`Pointer moved: ${moved.from.slice(0, 7)} → ${moved.to.slice(0, 7)}`);
    const fileRow = inside.locator('.scm-row[data-path="libs/core/a.txt"]');
    await expect(fileRow).toBeVisible();
    await expect(inside.locator('.scm-row[data-path="libs/core/new-inside.txt"]')).toBeVisible();

    // read-only inside: hovering a file inside offers no verb that would run
    // in the superproject
    await fileRow.hover();
    for (const id of ['scm-row-stage', 'scm-row-unstage', 'scm-row-discard', 'scm-row-hunks', 'scm-row-history']) {
      await expect(fileRow.locator(`[data-testid="${id}"]`)).toHaveCount(0);
    }

    // the diff: `beta` exists only in the SUBMODULE's committed version, so it
    // is on screen only if the left side was read from the submodule's own
    // repository — an empty left side would show the file as all new
    await fileRow.locator('.scm-row-open').click();
    const editor = w.locator('.monaco-diff-editor').first();
    await expect(editor).toContainText('gamma from the submodule', { timeout: 20_000 });
    await expect(editor).toContainText('beta');

    // at the size the window really got, the expanded rows stay inside the list
    const list = (await w.locator('.scm-sidebar').first().boundingBox())!;
    const rowBox = (await fileRow.boundingBox())!;
    expect(rowBox.x + rowBox.width, `row overflows the list at a ${width}px window`).toBeLessThanOrEqual(
      list.x + list.width + 0.5
    );
    const name = await fileRow.locator('.scm-name').evaluate((el) => ({ shown: el.clientWidth, needs: el.scrollWidth }));
    expect(name.needs, 'a.txt is cut off').toBeLessThanOrEqual(name.shown);
  });

  test('a submodule that is not checked out says so quietly', async () => {
    const { superDir } = repos();
    a = await launchApp({ seedFolder: superDir, env: DIRECT });
    const { w } = await openAtCiSize(a, superDir);
    await expect(subRow(w, 'vendor/un')).toBeVisible();
    await subRow(w, 'vendor/un').click();
    const inside = detail(w, 'vendor/un');
    await expect(inside).toHaveAttribute('data-state', 'uninitialised', { timeout: 20_000 });
    await expect(inside).toContainText('Not checked out here, so its files cannot be shown');
  });
});
