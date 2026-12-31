// Issue 2399: Pull stops for a file that Git ignores here and the pull would write over, and
// says which in the box of "Merge locally". Which files count is `src/main/git/steps-keep.test.ts`
// with real git; what only this can say is that the names get from there to a box on the screen.
// The box of "Update from main" is in `projects.spec.ts`.
import { test, expect } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, LaunchedApp, onTestDisplay, registerTempDir } from './fixtures/app';

const ID = ['-c', 'user.email=e2e@switchboard.test', '-c', 'user.name=switchboard e2e', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath='];
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', [...ID, ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();

test.describe('a pull that would write over an ignored file (issue 2399)', () => {
  let a: LaunchedApp | undefined;

  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  // The names git gives start at the repository's top folder, and a session can be in a subfolder:
  // there the same file is somewhere else (review of issue 2399).
  for (const [where, inside, file] of [
    ['the top folder', '', 'local.cfg'],
    ['a subfolder', 'pkg/app', 'pkg/app/local.cfg'],
  ] as const) test(`from ${where}: it changes nothing and names the file; with the file moved away it goes through`, async () => {
    const root = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-2399-')));
    const theirs = path.join(root, 'theirs');
    const mine = path.join(root, 'mine');
    fs.mkdirSync(theirs);
    git(theirs, 'init', '-q', '-b', 'main');
    fs.mkdirSync(path.join(theirs, 'pkg', 'app'), { recursive: true });
    fs.writeFileSync(path.join(theirs, 'pkg', 'app', 'README.md'), '# app\n');
    git(theirs, 'add', '.');
    git(theirs, 'commit', '-q', '-m', 'init');
    git(root, 'clone', '-q', theirs, mine);
    const before = git(mine, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(theirs, file), 'theirs\n');
    git(theirs, 'add', '.');
    git(theirs, 'commit', '-q', '-m', 'a local.cfg for all');
    const after = git(theirs, 'rev-parse', 'HEAD');
    fs.appendFileSync(path.join(mine, '.git', 'info', 'exclude'), 'local.cfg\n');
    fs.writeFileSync(path.join(mine, file), 'mine\n');
    // so that the first status says "1 behind", and there is a ↓
    git(mine, 'fetch', '-q');

    a = await launchApp({ seedFolder: path.join(mine, inside) });
    const w = a.window;
    await a.app.evaluate(
      ({ BrowserWindow }, box) => BrowserWindow.getAllWindows()[0]?.setBounds(box),
      onTestDisplay(a, { x: 20, y: 20, width: 1400, height: 950 })
    );
    await w.locator('[data-testid="view-tabs"] [data-vtab="diff"]').first().click({ timeout: 25_000 });
    const pull = w.getByTestId('scm-pull');
    await pull.click({ timeout: 20_000 });

    const box = w.getByTestId('update-stopped-dialog');
    await expect(box).toContainText("Couldn't pull into main", { timeout: 30_000 });
    await expect(box.locator('[data-update-words]')).toContainText('Nothing was changed');
    await expect(box.locator('[data-update-files]')).toHaveText(file);
    await expect(box.locator('[data-update-from]')).toHaveCount(inside ? 1 : 0);
    await expect(w.locator('.scm-write-error')).toHaveCount(0);
    expect(fs.readFileSync(path.join(mine, file), 'utf8')).toBe('mine\n');
    expect(git(mine, 'rev-parse', 'HEAD')).toBe(before);
    await box.getByRole('button', { name: 'Close' }).click();
    await expect(box).toBeHidden();

    fs.renameSync(path.join(mine, file), path.join(root, 'kept.cfg'));
    await pull.click();
    await expect.poll(() => git(mine, 'rev-parse', 'HEAD'), { timeout: 30_000 }).toBe(after);
    await expect(box).toHaveCount(0);
  });
});
