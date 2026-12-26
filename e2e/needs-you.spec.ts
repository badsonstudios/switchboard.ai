// The Needs you block at the top of the Sessions list (issue 2249, DESIGN 5.40
// part E), in the real app.
//
// The rules (what is held back, what is said, what a press too soon does) are
// unit tests: `NeedsYou.test.tsx`. What only the app can show: the answer
// arrives in the session that asked, whichever project it is in, and the screen
// does not move for it; the block, the session's own bar and Events are one
// request; the five minutes end it here too; and it fits a narrow list in all
// three looks. The PM session's strip is in `pm-worker-asks.spec.ts`.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  closeSettings,
  launchApp,
  type LaunchedApp,
  openSettingsTab,
  permissionHolder,
  permissionHolderBash,
  permissionHolderEdit,
  streamPrompter,
  tempProjectFolder,
} from './fixtures/app';

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};
const row = (w: Page, title: string): Locator =>
  w.locator('nav .rail-row').filter({ has: w.locator('[data-rail-title]').getByText(title, { exact: true }) });
const tab = (w: Page, title: string): Locator => w.locator('.dv-tab').filter({ hasText: title });
const block = (w: Page): Locator => w.locator('nav [data-needs-you-block]');
const lines = (w: Page): Locator => block(w).locator('[data-needs-line]');
const line = (w: Page, session: string): Locator =>
  lines(w).filter({ has: w.locator('[data-needs-session]').getByText(session, { exact: true }) });
const want = (l: Locator): Locator => l.locator('[data-needs-want]');
/** open a line, and wait until a press in it counts */
async function open(l: Locator): Promise<void> {
  await l.locator('[data-needs-toggle]').click();
  await expect(l.locator('[data-needs-request]')).toHaveAttribute('data-armed', 'true');
}
const allow = (l: Locator): Locator => l.locator('[data-needs-allow]');

function makeRepo(name: string): string {
  const repo = path.join(fs.realpathSync.native(tempProjectFolder()), name);
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, 'README.md'), `# ${name}\n`);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return repo;
}

/** the list as wide as this, by its own handle */
async function widen(w: Page, to: number): Promise<void> {
  const nav = (await w.locator('nav').boundingBox())!;
  const handle = (await w.getByTitle('Drag to resize the rail').boundingBox())!;
  const y = handle.y + handle.height / 2;
  await w.mouse.move(handle.x + handle.width / 2, y);
  await w.mouse.down();
  await w.mouse.move(nav.x + to, y, { steps: 8 });
  await w.mouse.up();
  await expect.poll(async () => Math.round((await w.locator('nav').boundingBox())!.width)).toBe(to);
}

test.describe('the Needs you block (issue 2249)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  const pick = (dir: string): Promise<void> =>
    a!.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, dir);

  /** Sessions `alpha` and `beta`, each in a project of its own name, and `plain` in none, whose card is on screen. */
  async function running(): Promise<{ w: Page; dirs: Record<'alpha' | 'beta' | 'plain', string> }> {
    const dirs = {
      alpha: makeRepo('alpha'),
      beta: makeRepo('beta'),
      plain: path.join(fs.realpathSync.native(tempProjectFolder()), 'plain'),
    };
    fs.mkdirSync(dirs.plain);
    a = await launchApp({ seedFolder: dirs.alpha, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    await expect(row(w, 'alpha')).toBeVisible({ timeout: 25_000 });
    for (const name of ['beta', 'plain'] as const) {
      await pick(dirs[name]);
      await w.getByRole('button', { name: '+ session' }).click();
      await expect(row(w, name)).toBeVisible({ timeout: 25_000 });
    }
    for (const name of ['alpha', 'beta'] as const) {
      await pick(dirs[name]);
      await w.locator('[data-rail-open-project]').click();
      const dlg = w.getByTestId('open-project-dialog');
      await dlg.locator('[data-open-project-browse]').click();
      await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
      await dlg.locator('[data-open-project-ok]').click();
      await expect(dlg).toBeHidden();
    }
    await expect(w.locator('[data-project-card]')).toHaveCount(2, { timeout: 15_000 });
    for (const name of ['alpha', 'beta', 'plain']) {
      await row(w, name).locator('[data-rail-title]').click();
      await expect(w.getByPlaceholder(new RegExp(`^Message ${name}`)).locator('visible=true')).toBeVisible({ timeout: 25_000 });
    }
    return { w, dirs };
  }
  /** what a session's AI said */
  const saidIn = (w: Page, name: string): Promise<string> =>
    w.evaluate(async (title) => {
      const cards = await window.switchboard.sessions.cards();
      const live = cards.find((c) => c.title === title)?.liveId;
      return live ? JSON.stringify(await window.switchboard.transcripts.blocks(live)) : '';
    }, name);

  test('two projects and a session in none: allowed, denied and chosen from the block, and the screen stays put', async () => {
    test.setTimeout(150_000);
    const { w, dirs } = await running();

    // ── nothing waits: it takes no room at all ───────────────────────────────
    expect((await block(w).boundingBox())!.height).toBe(0);
    await expect(block(w)).toHaveText('');

    await permissionHolder(a!)('alpha', 'from-alpha.sh');
    await expect(want(line(w, 'alpha'))).toContainText('from-alpha.sh', { timeout: 15_000 });
    await streamPrompter(a!)('beta', '!ask1');
    await expect(want(line(w, 'beta'))).toHaveText('Which colour do you prefer?', { timeout: 15_000 });
    await permissionHolder(a!)('plain', 'from-plain.sh');
    await expect(lines(w)).toHaveCount(3, { timeout: 15_000 });

    // ── each with its project and its project's colour; the plain one without ─
    await expect(line(w, 'alpha').locator('[data-needs-project]')).toHaveText('alpha');
    await expect(line(w, 'beta').locator('[data-needs-project]')).toHaveText('beta');
    const colours = await lines(w).locator('[data-needs-colour]').evaluateAll((els) => els.map((el) => el.getAttribute('data-needs-colour')));
    expect(new Set(colours).size).toBe(2);
    await expect(line(w, 'plain').locator('[data-needs-project]')).toHaveCount(0);

    // ── allowed: the session goes on, in its own folder ──────────────────────
    await open(line(w, 'alpha'));
    await expect(line(w, 'alpha').locator('[data-needs-approval]')).toContainText('from-alpha.sh');
    await expect(allow(line(w, 'alpha'))).toBeInViewport({ ratio: 1 });
    await allow(line(w, 'alpha')).click();
    await expect.poll(() => fs.existsSync(path.join(dirs.alpha, 'from-alpha.sh')), { timeout: 15_000 }).toBe(true);
    await expect(line(w, 'alpha')).toHaveCount(0);

    // ── a choice ─────────────────────────────────────────────────────────────
    await open(line(w, 'beta'));
    await line(w, 'beta').locator('[data-question-option="Green"]').click();
    await line(w, 'beta').getByTestId('question-submit').click();
    await expect.poll(() => saidIn(w, 'beta'), { timeout: 15_000 }).toContain('ANSWERS: Which colour do you prefer?=Green');
    await expect(line(w, 'beta')).toHaveCount(0);

    // ── denied, and the session's own bar, which is on screen, goes with it ──
    await expect(w.locator('[data-approval-bar="Write"]:visible')).toHaveCount(1);
    await open(line(w, 'plain'));
    await line(w, 'plain').locator('[data-needs-deny]').click();
    await expect.poll(() => saidIn(w, 'plain'), { timeout: 15_000 }).toContain('denied write to');
    expect(fs.existsSync(path.join(dirs.plain, 'from-plain.sh'))).toBe(false);
    await expect(w.locator('[data-approval-bar="Write"]:visible')).toHaveCount(0);

    // ── nobody was sent anywhere, and the room is given back ─────────────────
    await expect(tab(w, 'plain')).toBeVisible();
    await expect(tab(w, 'alpha')).toHaveCount(0);
    await expect(tab(w, 'beta')).toHaveCount(0);
    await expect.poll(async () => (await block(w).boundingBox())!.height).toBe(0);
  });

  test('Open session lands on the request in another project; answered there, closed there or run out, it leaves', async () => {
    test.setTimeout(150_000);
    const { w, dirs } = await running();

    // ── the session was left on another tab of its card ──────────────────────
    await row(w, 'beta').locator('[data-rail-title]').click();
    await expect(tab(w, 'beta')).toBeVisible();
    await permissionHolder(a!)('beta', 'from-beta.sh');
    await expect(line(w, 'beta')).toHaveCount(1, { timeout: 15_000 });
    await w.locator('[data-vtab]:visible:not([data-vtab="feed"])').first().click();
    await expect(w.locator('[data-approval-bar]:visible')).toHaveCount(0);
    await row(w, 'plain').locator('[data-rail-title]').click();
    await expect(tab(w, 'beta')).toHaveCount(0);

    await line(w, 'beta').locator('[data-needs-open-session]').click();
    await expect(tab(w, 'beta')).toBeVisible();
    const bar = w.locator('[data-approval-bar="Write"]:visible');
    await expect(bar).toContainText('from-beta.sh');
    // opening the session answers nothing
    await expect(line(w, 'beta')).toHaveCount(1);
    await bar.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect.poll(() => fs.existsSync(path.join(dirs.beta, 'from-beta.sh')), { timeout: 15_000 }).toBe(true);
    await expect(line(w, 'beta')).toHaveCount(0);

    // ── a session that is closed takes its request along ─────────────────────
    await permissionHolder(a!)('beta', 'never.sh');
    await expect(line(w, 'beta')).toHaveCount(1, { timeout: 15_000 });
    await w.evaluate(async () => {
      const c = (await window.switchboard.sessions.cards()).find((x) => x.title === 'beta')!;
      await window.switchboard.sessions.closeCard(c.cardId);
    });
    await expect(line(w, 'beta')).toHaveCount(0, { timeout: 15_000 });

    // ── nobody answers: main's own five-minute timer, which is made to run
    //    three seconds here; everything it does when it ends is the real thing
    await a!.app.evaluate(() => {
      const real = globalThis.setTimeout;
      globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) =>
        real(fn, ms === 300_000 ? 3_000 : ms, ...(rest as []))) as typeof setTimeout;
    });
    await permissionHolder(a!)('alpha', 'too-late.sh');
    await expect(line(w, 'alpha')).toHaveCount(1, { timeout: 15_000 });
    await line(w, 'alpha').locator('[data-needs-toggle]').click();
    await expect(line(w, 'alpha')).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(async () => (await block(w).boundingBox())!.height).toBe(0);
    expect(fs.existsSync(path.join(dirs.alpha, 'too-late.sh'))).toBe(false);
  });

  test('in the narrowest list, in all three looks: nothing runs off, and a command that is too long is held', async () => {
    test.setTimeout(150_000);
    const { w } = await running();
    const long = `echo start ${Array.from({ length: 90 }, (_, i) => `argument-${i}`).join(' ')} end-of-it`;
    await permissionHolderBash(a!)('alpha', long);
    await expect(line(w, 'alpha')).toHaveCount(1, { timeout: 15_000 });
    await permissionHolderEdit(a!)('plain', 'one');
    await expect(line(w, 'plain')).toHaveCount(1, { timeout: 15_000 });
    await widen(w, 200);

    for (const look of ['tree', 'column', 'boxed']) {
      const dialog = await openSettingsTab(w, 'appearance');
      await dialog.locator(`[data-list-look-option="${look}"]`).check();
      await expect(w.locator('nav')).toHaveAttribute('data-list-look', look);
      await closeSettings(w);

      // ── a short change: all of it, with both buttons, and Allow is not held ─
      await open(line(w, 'plain'));
      const short = line(w, 'plain');
      await expect(short.locator('[data-needs-approval]')).toContainText('old-one');
      await expect(short.locator('[data-needs-approval]')).toContainText('new-one');
      await expect(allow(short)).toBeInViewport({ ratio: 1 });
      await expect(short.locator('[data-needs-deny]')).toBeInViewport({ ratio: 1 });
      await expect(allow(short)).not.toHaveAttribute('aria-disabled', 'true');
      for (const l of await lines(w).all()) await expect(l.locator('[data-needs-open-session]')).toBeVisible();
      const wide = await block(w).evaluate((el) => {
        const edge = el.getBoundingClientRect().right;
        const list = el.querySelector('[data-needs-you-list]')!;
        return {
          over: list.scrollWidth - list.clientWidth,
          out: [...el.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().right > edge).map((b) => b.textContent),
          // the sessions keep a part of the list
          rest: document.querySelector('.rail-scroll')!.clientHeight,
        };
      });
      expect(wide.over, look).toBeLessThanOrEqual(0);
      expect(wide.out, look).toEqual([]);
      expect(wide.rest, look).toBeGreaterThan(40);

      // ── a long command ─────────────────────────────────────────────────────
      await open(line(w, 'alpha'));
      await expect(allow(line(w, 'alpha'))).toHaveAttribute('aria-disabled', 'true');
      await allow(line(w, 'alpha')).click({ force: true });
      await expect(line(w, 'alpha')).toHaveCount(1);
    }

    await line(w, 'alpha').locator('[data-approval-read-all]').click();
    const reader = w.getByTestId('approval-reader');
    await expect(reader).toContainText('end-of-it');
    await reader.locator('[data-approval-reader-allow]').click();
    await expect(reader).toBeHidden();
    await expect(line(w, 'alpha')).toHaveCount(0, { timeout: 15_000 });
    await expect(line(w, 'plain')).toHaveCount(1);
  });
});
