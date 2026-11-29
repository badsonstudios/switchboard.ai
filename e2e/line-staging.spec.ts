// Staging individual lines (issue 1056), end to end.
//
// The synthesiser's arithmetic is unit-tested (`shared/git-line-patch.test.ts`),
// the same patches are driven through real `git apply --unidiff-zero` with the
// index read back (`main/git/git-service.test.ts`), and the picking surface is
// tested against an injected bridge (`ScmSidebar.test.tsx`). What only this can
// say:
//
//   1. the picks made in the REAL pane — by keyboard as well as by mouse — reach
//      the REAL main process through the real preload and capability gate with
//      `zeroContext` intact (main reads that flag one key at a time, so a wrong
//      spelling anywhere would silently send the whole-hunk path, which refuses a
//      zero-context patch);
//   2. what lands in the index is what was picked, read back with `git show :f`
//      from outside the app — the assertion that caught item 14's first attempt;
//   3. the file on disk is untouched.
import { test, expect, Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, LaunchedApp, registerTempDir } from './fixtures/app';

/** The fake provider, so the seeded session never starts a real `claude`. */
const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };

const WORDS = [
  'one', 'two', 'three', 'four', 'five', 'six',
  'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
];
const lines = (ws: string[]): string => ws.map((w) => `${w}\n`).join('');
const BASE = lines(WORDS);
/**
 * Two parts: `one two` → `ONE TWO` at the top (git writes it `-one -two +ONE
 * +TWO`, the order that broke the edited-hunk-body approach), and `twelve` →
 * `TWELVE` at the bottom, far enough down to be a separate part.
 */
const NEXT = lines(['ONE', 'TWO', ...WORDS.slice(2, 11), 'TWELVE']);

function repo(): string {
  const dir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-1056-')));
  const git = (args: string[]): void => {
    execFileSync('git', args, { cwd: dir, stdio: 'ignore', windowsHide: true });
  };
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'e2e@switchboard.test']);
  git(['config', 'user.name', 'switchboard e2e']);
  git(['config', 'commit.gpgsign', 'false']);
  // the fixture states its line endings rather than inheriting the runner's
  git(['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(dir, 'f.txt'), BASE);
  git(['add', '.']);
  git(['-c', 'core.hooksPath=', 'commit', '-m', 'fixture']);
  fs.writeFileSync(path.join(dir, 'f.txt'), NEXT);
  return dir;
}

/** What the INDEX holds for the file — read by git, outside the app. */
const staged = (dir: string): string =>
  execFileSync('git', ['show', ':f.txt'], { cwd: dir, encoding: 'utf8', windowsHide: true });

/** The checkbox of the line drawn exactly as `shown` (marker included). */
const pick = (w: Page, shown: string) =>
  w
    .locator('label.scm-line')
    .filter({ hasText: new RegExp(`^${shown.replace(/[+-]/g, (c) => `\\${c}`)}$`) })
    .locator('[data-testid="scm-line-pick"]');

test.describe('staging individual lines (issue 1056)', () => {
  let a: LaunchedApp | undefined;

  test.afterEach(async () => {
    await a?.cleanup();
    a = undefined;
  });

  test('⚠️⚠️ lines picked from TWO parts, by keyboard and mouse, land in the index exactly', async () => {
    const folder = repo();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    await w.locator('[data-testid="view-tabs"] [data-vtab="diff"]').first().click();
    const row = w.locator('.scm-row[data-path="f.txt"]').first();
    await expect(row).toBeVisible({ timeout: 25_000 });

    // ⊞ is a hover verb, as in item 14
    await row.hover();
    await row.locator('[data-testid="scm-row-hunks"]').click();
    const parts = w.locator('.scm-hunk');
    await expect(parts).toHaveCount(2, { timeout: 20_000 });

    // ⚠️ KEYBOARD: open the first part with Enter, tick `-one` with Space
    const toggles = w.locator('[data-testid="scm-hunk-lines"]');
    await toggles.nth(0).focus();
    await w.keyboard.press('Enter');
    await expect(toggles.nth(0)).toHaveAttribute('aria-expanded', 'true');
    await pick(w, '-one').focus();
    await w.keyboard.press('Space');
    await expect(pick(w, '-one')).toBeChecked();

    // mouse for the rest: `+ONE` in the first part, `+TWELVE` alone in the second
    await pick(w, '+ONE').click();
    await toggles.nth(1).click();
    await pick(w, '+TWELVE').click();

    const stage = w.locator('[data-testid="scm-lines-stage"]');
    await expect(stage).toHaveText('Stage 3 lines');
    await stage.focus();
    await w.keyboard.press('Enter');

    // ⭐ THE INDEX, read by git from outside the app. `ONE` takes `one`'s place
    // (NOT `two, ONE` — the edited-body bug), `two` and `TWO` are untouched by
    // the selection, and `TWELVE` goes after the kept `twelve`.
    const expected = lines(['ONE', ...WORDS.slice(1), 'TWELVE']);
    await expect.poll(() => staged(folder), { timeout: 20_000 }).toBe(expected);

    // the file on disk is exactly as the user left it
    expect(fs.readFileSync(path.join(folder, 'f.txt'), 'utf8')).toBe(NEXT);
    // the picks went with the list they belonged to
    await expect(stage).toHaveCount(0);
    // and the file now has both a staged and an unstaged half
    await expect(w.locator('.scm-row[data-path="f.txt"]')).toHaveCount(2, { timeout: 20_000 });
  });
});
