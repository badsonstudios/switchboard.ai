// Moving a group by dragging it, with a REAL pointer (issue 1671).
//
// `groups.spec.ts` and the strip's unit tests drive the group drag by
// dispatching `dragstart` / `dragover` / `drop` straight at the elements. That
// proves the handlers, and nothing about the gesture: it skips the press, the
// browser's own decision to start a drag from whatever is under the pointer,
// its hit testing as the pointer travels, and whether the drop lands where the
// line said. Playwright's mouse in Chromium is a native HTML5 drag, so these
// tests press on the group's name, carry it over another group and let go,
// exactly as a person does, in both placements, in every group style, with a
// project's card drawn above the groups, and then restart to read the order
// back.
import { test, expect, Page, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  launchApp,
  LaunchedApp,
  tempProjectFolder,
  openSettingsTab,
  closeSettings,
  expectSaved,
  uiValue,
} from './fixtures/app';
import { GROUP_STYLES } from '../src/renderer/src/lib/group-style';

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
};

/** a one-commit repo, so the session in it can be opened as a project */
function tempRepo(): string {
  const repo = path.join(tempProjectFolder(), 'drag-repo');
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return repo;
}

/** open the seeded session's repo as a project: its card is drawn above every group */
async function openProject(a: LaunchedApp, repo: string): Promise<void> {
  const w = a.window;
  await a.app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
  }, repo);
  await w.locator('[data-rail-open-project]').click();
  const dlg = w.getByTestId('open-project-dialog');
  await expect(dlg).toBeVisible();
  await dlg.locator('[data-open-project-browse]').click();
  await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', {
    timeout: 15_000,
  });
  await dlg.locator('[data-open-project-ok]').click();
  await expect(dlg).toBeHidden();
  await expect(w.locator('[data-project-card]')).toBeVisible({ timeout: 15_000 });
}

async function makeGroups(w: Page, names: string[]): Promise<void> {
  for (const name of names) {
    await w.getByTitle('Create a persistent group').click();
    await w.getByText('New group', { exact: true }).dblclick();
    await w.locator('input:focus').fill(name);
    await w.locator('input:focus').press('Enter');
    await expect(w.getByText(name, { exact: true })).toBeVisible();
  }
}

/**
 * Press on `grab`, travel, and let go over `at` (a point inside `over`). The
 * first short move is what starts the drag: the browser only begins one once
 * the pointer has really travelled from where it was pressed. Asserts that the
 * drop line is showing before letting go — the line and the landing come from
 * one function, so a line with no landing would be a bug of its own.
 */
async function realDrag(
  w: Page,
  grab: Locator,
  over: Locator,
  at: (box: { x: number; y: number; width: number; height: number }) => { x: number; y: number },
  line: Locator
): Promise<void> {
  // Aim only at what is on screen, and hold still where the list cannot run.
  // In a short window (Windows CI's is 1024x720) the list needs a scroll, and
  // a bounding box does not know that: the bottom of the last card can sit
  // below the list's visible bottom, over the footer (issue 1761, whose
  // two-line header left the list 21px less room). And a pointer resting in
  // the 40px edge band of a list that can still scroll that way scrolls it
  // (issue 1727), so the card moves out from under a point measured before.
  // Centring the target (as far as the list goes) settles both: either it is
  // clear of the band, or the list is already at its end. A person scrolls to
  // the card first too. Both ends of the drag must then be in view.
  await over.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
  await expect(over).toBeInViewport({ ratio: 1 });
  await expect(grab).toBeInViewport({ ratio: 1 });
  const from = (await grab.boundingBox())!;
  const sx = from.x + from.width / 2;
  const sy = from.y + from.height / 2;
  await w.mouse.move(sx, sy);
  await w.mouse.down();
  await w.mouse.move(sx + 4, sy - 8, { steps: 4 });
  const to = at((await over.boundingBox())!);
  await w.mouse.move(to.x, to.y, { steps: 12 });
  // one more step, standing still in all but name: a browser repeats
  // `dragover` while the pointer rests, Playwright only sends one per move,
  // and the last crossing between two children of the target may have been
  // a `dragleave` that took the line down
  await w.mouse.move(to.x + 1, to.y);
  await expect(line).toHaveCount(1);
  await w.mouse.up();
}

test.describe('a group moves by a real drag, and the order survives a restart (issue 1671)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('the list on the left: every group style, with a project card above the groups', async () => {
    test.setTimeout(300_000);
    const repo = tempRepo();
    a = await launchApp({ seedFolder: repo });
    const first = a;
    const w = first.window;
    await expect(w.locator('nav .rail-row').first()).toBeVisible({ timeout: 25_000 });
    await openProject(first, repo);
    await makeGroups(w, ['One', 'Two', 'Three']);

    // textContent, not innerText: the spine style draws names in capitals
    const order = (page: Page): Promise<string[]> =>
      page.locator('nav [data-group-head] [data-rail-group-toggle]').allTextContents();
    const name = (page: Page, n: string) =>
      page.locator('nav [data-group-head] [data-rail-group-toggle]', { hasText: n }).first();
    const card = (page: Page, n: string) =>
      page.locator('nav [data-group-card][data-group-kind="group"]', {
        has: page.locator('[data-group-head] [data-rail-group-toggle]', { hasText: n }),
      });
    expect(await order(w)).toEqual(['One', 'Two', 'Three']);

    // The bottom group, dropped on the top edge of the top one, becomes the
    // top: one turn of the list per style, so every style has to move it.
    let expected = ['One', 'Two', 'Three'];
    for (const style of GROUP_STYLES) {
      const settings = await openSettingsTab(w, 'appearance');
      await settings.locator(`[data-group-style-option="${style}"]`).check();
      await closeSettings(w);
      await expect(w.locator('nav')).toHaveAttribute('data-group-style', style);

      const [top, , bottom] = expected;
      await realDrag(
        w,
        name(w, bottom),
        card(w, top),
        (b) => ({ x: b.x + b.width / 2, y: b.y + Math.min(6, b.height / 4) }),
        w.locator('nav [data-group-drop-line="before"]')
      );
      expected = [bottom, ...expected.slice(0, 2)];
      await expect.poll(() => order(w), { message: `group style ${style}` }).toEqual(expected);
      await expect(w.locator('[data-group-drop-line]')).toHaveCount(0);
    }

    // ...and DOWN: the top group, dropped on the bottom half of the bottom one
    {
      const [top, , bottom] = expected;
      await realDrag(
        w,
        name(w, top),
        card(w, bottom),
        (b) => ({ x: b.x + b.width / 2, y: b.y + b.height - Math.min(6, b.height / 4) }),
        w.locator('nav [data-group-drop-line="after"]')
      );
      expected = [...expected.slice(1), top];
      await expect.poll(() => order(w)).toEqual(expected);
    }

    // the project's card is still above every group
    const projectTop = (await w.locator('[data-project-card]').boundingBox())!.y;
    const groupTop = (await card(w, expected[0]).boundingBox())!.y;
    expect(projectTop).toBeLessThan(groupTop);

    await expectSaved(
      first.home,
      (ws) => (ws.groups ?? []).map((g) => g.name).join(',') === expected.join(','),
      'the groups in their dragged order'
    );
    await first.close();
    a = await launchApp({ home: first.home });
    const w2 = a.window;
    await expect(name(w2, 'Three')).toBeVisible({ timeout: 25_000 });
    expect(await order(w2)).toEqual(expected);
  });

  test('the strip across the top, with a project box beside the groups', async () => {
    test.setTimeout(240_000);
    const repo = tempRepo();
    a = await launchApp({ seedFolder: repo });
    const first = a;
    const w = first.window;
    await expect(w.locator('nav .rail-row').first()).toBeVisible({ timeout: 25_000 });
    await openProject(first, repo);
    await makeGroups(w, ['One', 'Two', 'Three']);
    await w.locator('[data-placement="top"]').click();
    const strip = (page: Page) => page.getByTestId('sessions-strip');
    await expect(strip(w)).toBeVisible();

    const order = (page: Page): Promise<string[]> =>
      strip(page).locator('[data-strip-group-kind="group"] [data-strip-group-name]').allInnerTexts();
    const cell = (page: Page, n: string) =>
      strip(page).locator('[data-strip-group-kind="group"]', {
        has: page.locator('[data-strip-group-name]', { hasText: n }),
      });
    const grab = (page: Page, n: string) => cell(page, n).locator('[data-strip-group-name]');
    const line = (edge: 'before' | 'after') => strip(w).locator(`[data-drop-line="${edge}"]`);
    expect(await order(w)).toEqual(['One', 'Two', 'Three']);

    // the last group, dropped on the start edge of the first: it leads
    await realDrag(w, grab(w, 'Three'), cell(w, 'One'), (b) => ({ x: b.x + 6, y: b.y + b.height / 2 }), line('before'));
    await expect.poll(() => order(w)).toEqual(['Three', 'One', 'Two']);
    await expect(strip(w).locator('[data-drop-line]')).toHaveCount(0);
    // ...and the first, dropped on the far edge of the last: it trails
    await realDrag(
      w,
      grab(w, 'Three'),
      cell(w, 'Two'),
      (b) => ({ x: b.x + b.width - 6, y: b.y + b.height / 2 }),
      line('after')
    );
    await expect.poll(() => order(w)).toEqual(['One', 'Two', 'Three']);
    // ...and a middle move, so the result is not the order it started in
    await realDrag(w, grab(w, 'Two'), cell(w, 'One'), (b) => ({ x: b.x + 6, y: b.y + b.height / 2 }), line('before'));
    await expect.poll(() => order(w)).toEqual(['Two', 'One', 'Three']);

    await expectSaved(
      first.home,
      (ws) =>
        (ws.groups ?? []).map((g) => g.name).join(',') === 'Two,One,Three' &&
        uiValue(ws, 'sessionsPlacement') === 'top',
      'the groups in their dragged order, with the strip placement'
    );
    await first.close();
    a = await launchApp({ home: first.home });
    const w2 = a.window;
    // the placement is remembered too, so the strip is what comes back
    await expect(strip(w2)).toBeVisible({ timeout: 25_000 });
    await expect(cell(w2, 'Three')).toBeVisible();
    expect(await order(w2)).toEqual(['Two', 'One', 'Three']);
  });
});
