// Which project Ctrl+Shift+N makes a new worktree in (issue 2237), in the real app.
//
// Two repositories opened as projects, with a session in the first. The units
// hold the rules (`clicked-place.test.ts`) and what a click in the list says
// (`SessionsRail.clicked.test.tsx`). What only the real app can show: that a
// click in the list, on a tab, in a session or in a window of its own reaches
// the command; and that a project's header has room for its name and its buttons
// at every width of the list.
//
// Set SB_SHOT_2193=<folder> to keep pictures of the header at each width.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, setTheme, skipPopoutOnLinux } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { palette, row } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const FIRST = 'Switchboard.ai';
const SECOND = 'Ashenfall';

const dialog = (w: Page): Locator => w.getByTestId('new-worktree-dialog');
/** Which project a new worktree is for; cancelled again. */
async function makesIn(w: Page, name: string, why: string): Promise<void> {
  // by the palette: a message box keeps the shortcut's keys to itself
  await palette(w, 'New worktree');
  await expect(dialog(w), why).toHaveAttribute('aria-label', `New worktree in ${name}`, { timeout: 15_000 });
  await dialog(w).locator('[data-new-worktree-cancel]').click();
  await expect(dialog(w)).toHaveCount(0);
}
const card = (w: Page, name: string): Locator =>
  w.locator('nav [data-project-card]', { has: w.locator('[data-project-name]', { hasText: name }) });
const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
};

/** two projects, the first with the seeded session in it, which is the active one */
async function twoProjects(): Promise<{ a: LaunchedApp; repos: string[] }> {
  const base = tempProjectFolder();
  const repos = [FIRST, SECOND].map((name) => {
    const repo = path.join(base, name);
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    return repo;
  });
  const a = await launchApp({ seedFolder: repos[0], env: ENV });
  const w = a.window;
  await expect(row(w, FIRST)).toBeVisible({ timeout: 25_000 });
  for (const repo of repos) {
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, repo);
    await w.locator('[data-rail-open-project]').click();
    const dlg = w.getByTestId('open-project-dialog');
    await dlg.locator('[data-open-project-browse]').click();
    await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
    await dlg.locator('[data-open-project-ok]').click();
    await expect(dlg).toBeHidden();
  }
  await expect(card(w, SECOND)).toBeVisible({ timeout: 15_000 });
  return { a, repos };
}

test.describe('which project a new worktree is for (issue 2237)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('working in the session in front is later than a click on another project', async () => {
    test.setTimeout(150_000);
    const two = await twoProjects();
    a = two.a;
    const w = a.window;
    // its fold: a click on it that opens nothing (its name opens its PM, which the third test does)
    const header = card(w, SECOND).locator('[data-project-toggle]');
    const tab = w.locator('.dv-tab', { hasText: FIRST }).first();
    const box = w.locator('.dv-content-container textarea').first();
    await tab.click();
    await box.click();

    // the keyboard is in the session as the header is clicked, and the app may put it back there
    await header.click();
    await makesIn(w, SECOND, 'the project clicked');
    // the dialog came and went, and nobody has been in the session since
    await makesIn(w, SECOND, 'the project clicked, asked again');

    // its tab, which is in front already
    await tab.click();
    await makesIn(w, FIRST, 'a click on the tab in front');
    await header.click();
    await makesIn(w, SECOND, 'the project clicked again');
    await box.click();
    await makesIn(w, FIRST, 'a click in the session');
    await header.click();
    await box.focus();
    await makesIn(w, SECOND, 'focus that nobody asked for');
    await box.focus();
    await w.keyboard.type('on we go');
    await expect(box).toHaveValue('on we go');
    await makesIn(w, FIRST, 'typing in the session');
  });

  test('a session in a window of its own counts as well', async () => {
    skipPopoutOnLinux();
    test.setTimeout(150_000);
    const two = await twoProjects();
    a = two.a;
    const w = a.window;
    await w.getByTitle('Pop out into its own window').click();
    await expect.poll(() => a!.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = a.app.windows().find((p) => p !== w)!;
    await expect(popout.locator('.dv-tabs-container .dv-tab')).toHaveCount(1, { timeout: 15_000 });
    await card(w, SECOND).locator('[data-project-name]').click();
    await popout.locator('.dv-content-container textarea').first().click();
    await palette(w, 'New worktree');
    await expect(dialog(w)).toHaveAttribute('aria-label', `New worktree in ${FIRST}`, { timeout: 15_000 });
  });

  test('the project clicked, and with nothing to go by it asks', async () => {
    test.setTimeout(150_000);
    const two = await twoProjects();
    a = two.a;
    const w = a.window;
    const dlg = w.getByTestId('new-worktree-dialog');
    const ask = dlg.locator('[data-new-worktree-project]');
    const cancel = async (): Promise<void> => {
      await dlg.locator('[data-new-worktree-cancel]').click();
      await expect(dlg).toHaveCount(0);
    };
    const press = (): Promise<void> => w.keyboard.press(`${MOD}+Shift+N`);

    // ── the project clicked, before the one of the session in front ──
    await row(w, FIRST).click();
    await press();
    await expect(dlg).toHaveAttribute('aria-label', `New worktree in ${FIRST}`, { timeout: 15_000 });
    await expect(ask).toHaveCount(0);
    await cancel();
    await card(w, SECOND).locator('[data-project-name]').click();
    await press();
    await expect(dlg).toHaveAttribute('aria-label', `New worktree in ${SECOND}`, { timeout: 15_000 });
    await cancel();

    // ── no session, and nothing clicked that is still there: it asks ──
    // (the session is clicked last, and then closed)
    await row(w, FIRST).click();
    w.on('dialog', (d) => void d.accept());
    await w.locator('.dv-tab .identity-tab').first().click({ button: 'middle' });
    await expect(row(w, FIRST)).toHaveCount(0, { timeout: 15_000 });
    // the project's PM comes up in its place, and is put away too: nothing is in front
    await expect(w.locator('.dv-tab').filter({ hasText: `PM: ${FIRST}` })).toBeVisible({ timeout: 15_000 });
    await w.locator('.dv-tab .identity-tab').first().click({ button: 'middle' });
    await expect(w.locator('.dv-tab')).toHaveCount(0);
    await press();
    await expect(ask.locator('option:checked')).toHaveText('Pick a project', { timeout: 15_000 });
    await dlg.locator('[data-new-worktree-purpose]').fill('which one');
    await expect(dlg.locator('[data-new-worktree-ok]')).toBeDisabled();
    await cancel();
    // the command palette's entry is the same command
    await w.keyboard.press(`${MOD}+Shift+P`);
    await w.getByPlaceholder('Type a command or a session name…').fill('New worktree');
    await w.keyboard.press('Enter');
    await expect(ask).toHaveValue('', { timeout: 15_000 });
    await dlg.locator('[data-new-worktree-purpose]').fill('which one');
    await ask.selectOption({ label: SECOND });
    await expect(dlg).toHaveAttribute('aria-label', `New worktree in ${SECOND}`);
    await expect(dlg.locator('[data-new-worktree-ok]')).toBeEnabled({ timeout: 15_000 });
    await cancel();

    // ── still no session, and a project clicked: that one, not the first ──
    await card(w, SECOND).locator('[data-project-name]').click();
    await press();
    await expect(dlg).toHaveAttribute('aria-label', `New worktree in ${SECOND}`, { timeout: 15_000 });
    await expect(ask).toHaveCount(0);
  });

  test('the header keeps its name and its buttons at every width, also with wider text', async () => {
    test.setTimeout(180_000);
    const two = await twoProjects();
    a = two.a;
    const w = a.window;
    const shots = process.env.SB_SHOT_2193;
    const nav = w.locator('nav').filter({ has: w.locator('[data-rail-header]') });
    const setWidth = async (px: number): Promise<void> => {
      const edge = (await nav.locator('.rail-resize').boundingBox())!;
      const box = (await nav.boundingBox())!;
      await w.mouse.move(edge.x + edge.width / 2, edge.y + 200);
      await w.mouse.down();
      await w.mouse.move(box.x + px, edge.y + 200, { steps: 4 });
      await w.mouse.up();
      await expect.poll(async () => Math.abs((await nav.boundingBox())!.width - px)).toBeLessThanOrEqual(3);
    };
    // a list of any length has a scroll bar, and that takes its width too
    await nav.locator('.rail-scroll').evaluate((el) => (el.style.overflowY = 'scroll'));
    /** everything on one project's header, as it is on screen */
    const measure = (name: string) =>
      card(w, name)
        .locator('[data-project-header]')
        .evaluate((head) => {
          const box = (sel: string) => head.querySelector(sel)!.getBoundingClientRect().toJSON() as DOMRect;
          const label = head.querySelector('[data-project-name]')!;
          return {
            head: head.getBoundingClientRect().toJSON() as DOMRect,
            overflows: head.scrollWidth > head.clientWidth,
            name: box('[data-project-name]'),
            wants: label.scrollWidth,
            plus: box('[data-project-new-worktree]'),
            menu: box('[data-project-menu]'),
          };
        });
    for (const theme of ['nordic', 'daylight']) {
      await setTheme(w, theme);
      for (const px of [286, 240, 200]) {
        await setWidth(px);
        for (const wider of [1, 1.1]) {
          await nav.evaluate((el, k) => {
            // CI's fonts are wider: the same letters, each a little further apart
            for (const x of el.querySelectorAll<HTMLElement>('[data-project-header] *, [data-rail-add-buttons] *')) {
              x.style.letterSpacing = k === 1 ? '' : `${(parseFloat(getComputedStyle(x).fontSize) * 0.55 * (k - 1)).toFixed(2)}px`;
            }
          }, wider);
          // the row at the top (Dan's order): read left to right, line by line, and none is cut or folded
          const row = await nav.locator('[data-rail-add-buttons]').evaluate((el) => {
            const line = el.getBoundingClientRect();
            return Array.from(el.children, (b) => {
              const r = b.getBoundingClientRect();
              return { says: b.textContent, x: r.left, y: r.top, height: r.height, inside: r.left >= line.left - 0.5 && r.right <= line.right + 0.5 };
            });
          });
          const onScreen = [...row].sort((p, q) => (Math.abs(p.y - q.y) > 4 ? p.y - q.y : p.x - q.x));
          const where = `the top row at ${px} px, text x${wider}, ${theme}`;
          expect(onScreen.map((b) => b.says), where).toEqual(['+ project', '+ session', '+ group']);
          expect(row.map((b) => b.inside), where).toEqual([true, true, true]);
          expect(Math.max(...row.map((b) => b.height)) - Math.min(...row.map((b) => b.height)), where).toBeLessThan(1);
          for (const name of [FIRST, SECOND]) {
            const m = await measure(name);
            const at = `${name} at ${px} px, text x${wider}, ${theme}`;
            expect(m.overflows, `${at}: nothing runs out of the header`).toBe(false);
            // the name: whole, or at least most of a long one
            expect(m.name.width, `${at}: the name can be read`).toBeGreaterThanOrEqual(Math.min(m.wants, 58));
            for (const [what, b] of Object.entries({ plus: m.plus, menu: m.menu })) {
              expect(b.width, `${at}: ${what} is drawn`).toBeGreaterThan(10);
              expect(b.left, `${at}: ${what} is in the header`).toBeGreaterThanOrEqual(m.head.left);
              expect(b.right, `${at}: ${what} is in the header`).toBeLessThanOrEqual(m.head.right);
            }
            expect(m.plus.right, `${at}: + is left of ⋯`).toBeLessThanOrEqual(m.menu.left);
          }
          if (shots) {
            const b = (await nav.boundingBox())!;
            await w.mouse.move(b.x + b.width + 300, b.y + 300);
            await w.screenshot({
              path: path.join(shots, `${theme}-${px}-x${wider}.png`),
              clip: { x: b.x, y: b.y, width: b.width + 4, height: 330 },
            });
          }
        }
      }
    }
  });
});
