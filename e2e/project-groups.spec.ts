// Project groups in the Sessions list (issue 1801), in the real app.
//
// Four temp repos opened as projects. With no group the list has no heading at
// all. Then: make a group from one project's ⋯ menu, add a second by the menu
// and a third by dragging it onto the heading, fold the group to one line,
// move the whole group below the loose project, and relaunch: the group, its
// members, its fold and the order are all still there. Removing the group
// keeps its projects.
//
// Only the real app can show this: the arrangement is stored by main next to
// the projects, the cards redraw from what main answers, and the fold lives in
// the ui blob that a relaunch reads back.
import { test, expect, Page, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, openSettingsTab, uiValue } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
};

/** every project card and group heading in the list, top to bottom */
const drawn = (page: Page): Promise<string[]> =>
  page.locator('nav [data-project-card] [data-project-name], nav [data-project-group-name]').evaluateAll((els) =>
    els.map((el) => (el.hasAttribute('data-project-group-name') ? `[${el.textContent}]` : (el.textContent ?? '')))
  );
const card = (page: Page, name: string): Locator =>
  page.locator('nav [data-project-card]', { has: page.locator('[data-project-name]', { hasText: name }) });

test.describe('project groups (issue 1801)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('make a group, fill it by menu and by drag, fold it, move it, relaunch, remove it', async () => {
    test.setTimeout(240_000);
    const base = tempProjectFolder();
    const mkRepo = (name: string): string => {
      const repo = path.join(base, name);
      fs.mkdirSync(repo);
      fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
      git(repo, 'init', '-q', '-b', 'main');
      git(repo, 'add', '.');
      git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
      return repo;
    };
    const repos = ['pg-native', 'pg-managed', 'pg-common', 'pg-other'].map(mkRepo);

    a = await launchApp({ seedFolder: repos[0] });
    const first = a;
    const w = first.window;
    await expect(w.locator('.rail-row')).toHaveCount(1, { timeout: 25_000 });
    for (const repo of repos) {
      await first.app.evaluate(({ dialog }, d) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
      }, repo);
      await w.locator('[data-rail-open-project]').click();
      const dlg = w.getByTestId('open-project-dialog');
      await dlg.locator('[data-open-project-browse]').click();
      await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', {
        timeout: 15_000,
      });
      await dlg.locator('[data-open-project-ok]').click();
      await expect(dlg).toBeHidden();
    }
    await expect.poll(() => drawn(w), { timeout: 15_000 }).toEqual(['pg-native', 'pg-managed', 'pg-common', 'pg-other']);

    // ── 0. no groups: nothing of a group is drawn ──
    await expect(w.locator('[data-project-group], [data-project-group-close]')).toHaveCount(0);

    // ── 1. MAKE ONE from a project's ⋯ menu: it asks for a name ──
    const menu = w.getByTestId('project-menu');
    await card(w, 'pg-native').locator('[data-project-menu]').click();
    await expect(menu.getByRole('menuitemradio', { name: 'None' })).toHaveAttribute('aria-checked', 'true');
    await menu.getByRole('menuitem', { name: 'New project group…' }).click();
    const nameBox = w.locator('[data-project-group-new-name]');
    await expect(nameBox).toBeFocused();
    await nameBox.fill('Protection PLUS 5');
    await nameBox.press('Enter');
    await expect
      .poll(() => drawn(w))
      .toEqual(['[Protection PLUS 5]', 'pg-native', 'pg-managed', 'pg-common', 'pg-other']);
    const group = w.locator('nav [data-project-group]');
    await expect(group).toHaveAttribute('data-project-group-look', 'bar');
    const body = w.locator('nav [data-project-group-body]');
    await expect(body.locator('[data-project-card]')).toHaveCount(1);

    // ── 2. ADD A SECOND by the menu ──
    await card(w, 'pg-managed').locator('[data-project-menu]').click();
    await menu.getByRole('menuitemradio', { name: 'Protection PLUS 5' }).click();
    await expect(body.locator('[data-project-card]')).toHaveCount(2);

    // ── 3. ADD A THIRD by dragging its card onto the heading ──
    // (the first is folded meanwhile: with a PM's row in every project the third
    // is below the end of the list on Windows CI's 720 px window)
    const fold = card(w, 'pg-native').locator('[data-project-toggle]');
    await fold.click();
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    const from = (await card(w, 'pg-common').locator('[data-project-name]').boundingBox())!;
    await w.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await w.mouse.down();
    await w.mouse.move(from.x + from.width / 2 + 4, from.y + from.height / 2 - 8, { steps: 4 });
    const head = (await group.locator('[data-project-group-head]').boundingBox())!;
    // the LOWER half of the heading joins; the upper half is "just above the group"
    const at = { x: head.x + head.width / 2, y: head.y + head.height * 0.8 };
    await w.mouse.move(at.x, at.y, { steps: 12 });
    await w.mouse.move(at.x + 1, at.y);
    await w.mouse.up();
    await expect(body.locator('[data-project-card]')).toHaveCount(3);
    await fold.click();
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(() => drawn(w)).toEqual(['[Protection PLUS 5]', 'pg-native', 'pg-managed', 'pg-common', 'pg-other']);
    await expect(body.locator('[data-project-card]', { hasText: 'pg-other' })).toHaveCount(0);

    // ── 3b. THE LOOK is a setting: the list follows it the moment it is picked ──
    const settings = await openSettingsTab(w, 'appearance');
    await expect(settings.locator('[data-project-group-style-option="bar"]')).toBeChecked();
    await expect(settings.locator('[data-project-group-style-preview]')).toHaveCount(3);
    await settings.locator('[data-project-group-style-option="bracket"]').check();
    await expect(group).toHaveAttribute('data-project-group-look', 'bracket');
    await expect(group.locator('[data-project-group-cap]')).toHaveCount(1);
    await w.keyboard.press('Escape');
    await expect(settings).toBeHidden();

    // ── 4. FOLD: three cards become one line that still counts ──
    await group.locator('[data-project-group-toggle]').click();
    await expect.poll(() => drawn(w)).toEqual(['[Protection PLUS 5]', 'pg-other']);
    await expect(group.locator('[data-project-group-counts]')).toContainText('3 projects · 3 sessions'); // their PMs: a plain session is at the end of the list
    await expect(w.locator('[data-project-group-close]')).toHaveCount(0);

    // ── 5. MOVE the whole group below the loose project, from its own menu ──
    await group.locator('[data-project-group-menu]').click();
    const groupMenu = w.getByTestId('project-group-menu');
    await expect(groupMenu.getByRole('menuitem', { name: 'Move project up' })).toHaveAttribute('aria-disabled', 'true');
    await groupMenu.getByRole('menuitem', { name: 'Move project down' }).click();
    await expect.poll(() => drawn(w)).toEqual(['pg-other', '[Protection PLUS 5]']);
    await expect(group.locator('[data-project-group-toggle]')).toBeFocused();

    // ── 6. A RELAUNCH keeps the group, its members, the order and the fold ──
    await expectSaved(
      first.home,
      (ws) => {
        const names = (ws.projects ?? []).map((p) => p.name).join(',');
        const groups = (ws as { projectGroups?: Array<{ name: string; projectIds: string[] }> }).projectGroups ?? [];
        const folded = (uiValue(ws, 'railCollapsed') as string[] | undefined) ?? [];
        return (
          names === 'pg-other,pg-native,pg-managed,pg-common' &&
          groups.length === 1 &&
          groups[0].name === 'Protection PLUS 5' &&
          groups[0].projectIds.length === 3 &&
          folded.some((k) => k.startsWith('projectGroup:')) &&
          uiValue(ws, 'projectGroupStyle') === 'bracket'
        );
      },
      'the group, its three projects, the order and the fold'
    );
    await first.close();
    a = await launchApp({ home: first.home });
    const w2 = a.window;
    await expect(w2.locator('nav [data-project-group]')).toBeVisible({ timeout: 25_000 });
    await expect.poll(() => drawn(w2)).toEqual(['pg-other', '[Protection PLUS 5]']);
    const group2 = w2.locator('nav [data-project-group]');
    await expect(group2).toHaveAttribute('data-project-group-look', 'bracket');
    await group2.locator('[data-project-group-toggle]').click();
    await expect.poll(() => drawn(w2)).toEqual(['pg-other', '[Protection PLUS 5]', 'pg-native', 'pg-managed', 'pg-common']);

    // ── 7. REMOVE the group: its projects stay where it was, ungrouped ──
    await group2.locator('[data-project-group-menu]').click();
    await w2.getByTestId('project-group-menu').getByRole('menuitem', { name: 'Remove project group' }).click();
    await expect(w2.locator('[data-project-group]')).toHaveCount(0);
    await expect.poll(() => drawn(w2)).toEqual(['pg-other', 'pg-native', 'pg-managed', 'pg-common']);
  });
});
