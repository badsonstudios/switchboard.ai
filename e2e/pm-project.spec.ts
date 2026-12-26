// Which project a new PM session is made in (issue 2193), in the real app.
//
// Two repositories opened as projects, with a session in the first. The units
// hold the rules (`pm-project.test.ts`), the form (`PmJobHost.test.tsx`) and
// the button (`SessionsRail.new-pm.test.tsx`). What only the real app can show:
// that a press on a project ends in a real PM session in THAT repository, that
// a click in the list reaches the form at the top, and that the header still
// has room for its name and its buttons at every width of the list. And that
// Ctrl+Shift+N, a new worktree, goes by the same rule (issue 2237).
//
// Set SB_SHOT_2193=<folder> to keep pictures of the header at each width.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, setTheme, skipPopoutOnLinux } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };
const WAIT = 'I will tell you what to work on here, and you will manage it. Wait for my first instruction.';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const FIRST = 'Switchboard.ai';
const SECOND = 'Ashenfall';

const form = (w: Page): Locator => w.getByTestId('pm-job-dialog');
const folderBox = (w: Page): Locator => form(w).locator('[data-pm-job-folder]');
const start = (w: Page): Locator => form(w).locator('[data-pm-job-start]');
const card = (w: Page, name: string): Locator =>
  w.locator('nav [data-project-card]', { has: w.locator('[data-project-name]', { hasText: name }) });
// the temp folder can have a second, short name (RUNNER~1 on CI), and the app may say either
const real = (p: string): string => (p ? fs.realpathSync.native(p).toLowerCase() : '');
const same = (a: string, b: string): boolean => real(a) === real(b);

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
  await expect(w.locator('nav .rail-row')).toHaveCount(1, { timeout: 25_000 });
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

/** the folder the form is set to, as the app spells it */
const chosen = (w: Page): Promise<string> => folderBox(w).inputValue();
/** the one PM session there is, with its card */
async function theOnlyPm(w: Page): Promise<{ title: string; folder: string; text?: string; items?: number }> {
  let found: { title: string; folder: string; text?: string; items?: number } | undefined;
  await expect
    .poll(
      async () => {
        const [records, cards] = await w.evaluate(async () => [
          await window.switchboard.pm.all(),
          (await window.switchboard.sessions.cards()) as Array<{ cardId: string; title: string; folder: string }>,
        ] as const);
        const c = cards.find((x) => x.cardId === records[0]?.cardId);
        if (records.length !== 1 || !c || !records[0].job) return false;
        found = { title: c.title, folder: c.folder, text: records[0].job.text, items: records[0].job.items.length };
        return true;
      },
      { timeout: 25_000 }
    )
    .toBe(true);
  return found!;
}

test.describe('which project + PM is for (issue 2193)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('+ PM on a project: one press and Start give a PM session in it, waiting for you', async () => {
    test.setTimeout(150_000);
    const two = await twoProjects();
    a = two.a;
    const w = a.window;
    // the other project has the active session, and was the last one clicked
    await card(w, FIRST).locator('.rail-row').click();
    await card(w, SECOND).getByRole('button', { name: `Start a PM session in ${SECOND}` }).click();
    await expect(form(w).locator('[data-pm-job-only]')).toHaveText(SECOND, { timeout: 15_000 });
    await expect(folderBox(w)).toHaveCount(0);
    await expect(form(w).locator('[data-pm-job-text]')).toHaveValue(WAIT);
    // the press was only that: the project is as open as it was
    await expect(card(w, SECOND).locator('[data-project-toggle]')).toHaveAttribute('aria-expanded', 'true');
    await start(w).click();
    await expect(form(w)).toHaveCount(0, { timeout: 15_000 });

    const pm = await theOnlyPm(w);
    expect(same(pm.folder, two.repos[1])).toBe(true);
    expect(pm).toMatchObject({ title: `${SECOND} PM`, text: WAIT, items: 0 });
    // it stands in that project, and says how things are rather than "splitting"
    const row = card(w, SECOND).locator('.rail-row').filter({ hasText: `${SECOND} PM` });
    await expect(row).toBeVisible({ timeout: 25_000 });
    await expect(row.locator('[data-pm-summary]')).toHaveText('No items yet');
    await w.getByTestId('view-tabs').getByRole('tab', { name: 'Board' }).click();
    await expect(w.locator('[data-pm-board] [data-pm-empty="no-items"]')).toContainText('No items yet', { timeout: 15_000 });
  });

  test('the top + PM: the project clicked, not the active session’s and not an old draft’s', async () => {
    test.setTimeout(150_000);
    const two = await twoProjects();
    a = two.a;
    const w = a.window;
    const top = w.locator('[data-rail-add-pm]');

    // ── a draft is left behind in the first project ──
    await card(w, FIRST).locator('.rail-row').click();
    await top.click();
    await expect(folderBox(w)).toBeVisible({ timeout: 15_000 });
    expect(same(await chosen(w), two.repos[0])).toBe(true);
    // the text it came with is selected, so typing replaces it
    await w.keyboard.type('Left from the first');
    await expect(form(w).locator('[data-pm-job-text]')).toHaveValue('Left from the first');
    await w.keyboard.press('Escape');
    await expect(form(w)).toHaveCount(0);

    // ── the second project's header is clicked: its words come along, its project does not ──
    await card(w, SECOND).locator('[data-project-name]').click();
    await top.click();
    await expect(form(w).locator('[data-pm-job-text]')).toHaveValue('Left from the first', { timeout: 15_000 });
    expect(same(await chosen(w), two.repos[1])).toBe(true);
    await start(w).click();
    await expect(form(w)).toHaveCount(0, { timeout: 15_000 });
    const pm = await theOnlyPm(w);
    expect(same(pm.folder, two.repos[1])).toBe(true);
    expect(pm.text).toBe('Left from the first');

    // ── gone to another session by its tab: the click before that is over ──
    // (a second session in this project: only its own cards have a tab on
    // screen, since each project has its own workspace, issue 2252)
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, two.repos[1]);
    await w.getByRole('button', { name: '+ session' }).click();
    await w.getByTestId('busy-folder-dialog').locator('[data-busy-folder-share]').click();
    const tab = (title: string): Locator => w.locator('.dv-tab', { hasText: title }).first();
    await expect(tab(SECOND)).toBeVisible({ timeout: 25_000 });
    await card(w, FIRST).locator('[data-project-name]').click();
    await tab('Left from the first').click();
    await expect(w.locator('nav .rail-row[data-selected="true"]')).toContainText('Left from the first');
    await top.click();
    await expect(folderBox(w)).toBeVisible({ timeout: 15_000 });
    expect(same(await chosen(w), two.repos[1])).toBe(true);
  });

  test('the top + PM: working in the session in front is later than a click on another project', async () => {
    test.setTimeout(150_000);
    const two = await twoProjects();
    a = two.a;
    const w = a.window;
    const header = card(w, SECOND).locator('[data-project-name]');
    const starts = async (repo: number, why: string): Promise<void> => {
      await w.locator('[data-rail-add-pm]').click();
      await expect(folderBox(w)).toBeVisible({ timeout: 15_000 });
      expect(same(await chosen(w), two.repos[repo]), why).toBe(true);
      await w.keyboard.press('Escape');
      await expect(form(w)).toHaveCount(0);
      // the form hands the keyboard back a frame later: before that, what is typed next would press the button
      await expect(w.locator('[data-rail-add-pm]')).toBeFocused();
    };
    const tab = w.locator('.dv-tab', { hasText: FIRST }).first();
    const box = w.locator('.dv-content-container textarea').first();
    await tab.click();
    await box.click();

    // the keyboard is in the session as the header is clicked, and the app may put it back there
    await header.click();
    await starts(1, 'the project clicked');
    // the form came and went, and nobody has been in the session since
    await starts(1, 'the project clicked, asked again');

    // its tab, which is in front already
    await tab.click();
    await starts(0, 'a click on the tab in front');
    await header.click();
    await starts(1, 'the project clicked again');
    await box.click();
    await starts(0, 'a click in the session');
    await header.click();
    await box.focus();
    await starts(1, 'focus that nobody asked for');
    await box.focus();
    await w.keyboard.type('on we go');
    await expect(box).toHaveValue('on we go');
    await starts(0, 'typing in the session');
  });

  test('the top + PM: a session in a window of its own counts as well', async () => {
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
    await w.locator('[data-rail-add-pm]').click();
    await expect(folderBox(w)).toBeVisible({ timeout: 15_000 });
    expect(same(await chosen(w), two.repos[0])).toBe(true);
  });

  test('nothing selected and two projects: none is picked, and Start waits for one', async () => {
    test.setTimeout(150_000);
    const two = await twoProjects();
    a = two.a;
    const w = a.window;
    // no session at all, and nothing clicked since the app opened
    const ids = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{ cardId: string }>;
    expect(ids).toHaveLength(1);
    w.on('dialog', (d) => void d.accept());
    await w.locator('.dv-tab .identity-tab').first().click({ button: 'middle' });
    await expect(w.locator('nav .rail-row')).toHaveCount(0, { timeout: 15_000 });

    await w.locator('[data-rail-add-pm]').click();
    await expect(folderBox(w)).toHaveValue('', { timeout: 15_000 });
    await expect(folderBox(w).locator('option:checked')).toHaveText('Pick a project or a folder');
    await expect(start(w)).toBeDisabled();
    await folderBox(w).selectOption({ label: SECOND });
    await expect(start(w)).toBeEnabled();
    expect(same(await chosen(w), two.repos[1])).toBe(true);
  });

  test('Ctrl+Shift+N: the project + PM would take, and with nothing to go by it asks (issue 2237)', async () => {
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
    await card(w, FIRST).locator('.rail-row').click();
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
    await card(w, FIRST).locator('.rail-row').click();
    w.on('dialog', (d) => void d.accept());
    await w.locator('.dv-tab .identity-tab').first().click({ button: 'middle' });
    await expect(w.locator('nav .rail-row')).toHaveCount(0, { timeout: 15_000 });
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
            pm: box('[data-project-new-pm]'),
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
          expect(onScreen.map((b) => b.says), where).toEqual(['+ project', '+ PM', '+ session', '+ group']);
          expect(row.map((b) => b.inside), where).toEqual([true, true, true, true]);
          expect(Math.max(...row.map((b) => b.height)) - Math.min(...row.map((b) => b.height)), where).toBeLessThan(1);
          for (const name of [FIRST, SECOND]) {
            const m = await measure(name);
            const at = `${name} at ${px} px, text x${wider}, ${theme}`;
            expect(m.overflows, `${at}: nothing runs out of the header`).toBe(false);
            // the name: whole, or at least most of a long one
            expect(m.name.width, `${at}: the name can be read`).toBeGreaterThanOrEqual(Math.min(m.wants, 58));
            for (const [what, b] of Object.entries({ pm: m.pm, plus: m.plus, menu: m.menu })) {
              expect(b.width, `${at}: ${what} is drawn`).toBeGreaterThan(10);
              expect(b.left, `${at}: ${what} is in the header`).toBeGreaterThanOrEqual(m.head.left);
              expect(b.right, `${at}: ${what} is in the header`).toBeLessThanOrEqual(m.head.right);
            }
            expect(m.plus.right, `${at}: + is left of ⋯`).toBeLessThanOrEqual(m.menu.left);
            // beside the name in a wide list, on a line below it in a narrow one
            if (px === 286) expect(m.pm.right, `${at}: + PM is before +`).toBeLessThanOrEqual(m.plus.left);
            else expect(m.pm.top, `${at}: + PM is under the name`).toBeGreaterThanOrEqual(m.name.bottom - 1);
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
