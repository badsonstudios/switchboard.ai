// What was skipped when a worktree was made, on the project card (issue 2175),
// in the real app.
//
// A project whose copy list names a file its main folder does not have, and a
// session that starts two workers in worktrees switchboard builds. Each worker
// is drawn once: the note about the file is one button on the project's row,
// open or folded, and says which worktree it is about. It used to be a card per
// worktree, which read as every worktree listed twice.
//
// Only the real app can show this: the build is main's, on a real repo, and
// the note has to find the worktree git lists by git's own spelling of its
// folder. The same for a PM session and a plain one.
import { test, expect, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, pollAsync } from './fixtures/app';
import { worksOn } from './fixtures/two-projects';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob } from './fixtures/pm-job';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
};

interface Answer {
  ok: boolean;
  reason?: string;
}
interface Seams {
  __switchboardStartAsBefore: (caller: string, input: Record<string, unknown>) => Promise<Answer>;
  __switchboardPm: { addItems: (caller: string, input: Record<string, unknown>) => Answer };
}

const NOTE = 'Not copied: .claude/.env is not in the main folder';

test.describe('the notes of a new worktree (issue 2175)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const cardOf = (title: string): Promise<{ cardId: string; liveId: string }> =>
    pollAsync(async () => {
      const cards = (await a!.window.evaluate(() => window.switchboard.sessions.cards())) as Array<{
        cardId: string;
        title: string;
        liveId?: string;
      }>;
      const c = cards.find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);

  const start = (from: string, args: Record<string, unknown>): Promise<Answer> =>
    a!.app.evaluate(
      (_e, [caller, input]) => (globalThis as unknown as Seams).__switchboardStartAsBefore(caller, input),
      [from, args] as const
    );

  /** a repo open as a project, its copy list naming a file that is not there */
  const openProject = async (name: string, pm = false): Promise<{ card: Locator; boss: { cardId: string; liveId: string } }> => {
    const repo = path.join(tempProjectFolder(), name);
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    a = await launchApp({
      seedFolder: repo,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' },
    });
    const w = a.window;
    await expect(w.getByText(name).first()).toBeVisible({ timeout: 25_000 });
    const boss = await cardOf(name);
    if (pm) await makePm(a, boss.cardId);
    await a.app.evaluate(({ dialog }, d) => {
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
    const card = w.locator('[data-project-card]');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await w.evaluate(async () => {
      const [p] = await window.switchboard.projects.list();
      await window.switchboard.projects.configure(p.id, { copyFiles: ['.claude/.env'] });
    });
    return { card, boss };
  };

  const jobsLeft = (): Promise<number> =>
    a!.window.evaluate(async () => (await window.switchboard.projects.jobs()).length);

  /** both worktrees say the same: once; read and dismissed there by keyboard alone */
  const readAndDismissOnHeader = async (card: Locator): Promise<void> => {
    const w = a!.window;
    const badge = card.locator('[data-project-header] [data-worktree-notes]');
    await expect(badge).toHaveCount(1, { timeout: 30_000 });
    await expect(card.locator('[data-worktree-notes]')).toHaveCount(1);
    await expect(card.locator('[data-worktree-job]')).toHaveCount(0);
    await expect(badge).toHaveAttribute('title', `${NOTE}\nIn feature/one, feature/two`);

    await badge.focus();
    await w.keyboard.press('Enter');
    const panel = card.locator('[data-worktree-notes-panel]');
    await expect(panel.locator('[data-worktree-note]')).toHaveCount(1);
    await expect(panel).toContainText(NOTE);
    // all of it inside the window, whatever size the window is
    const box = (await panel.boundingBox())!;
    const size = await w.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.w);
    expect(box.y + box.height).toBeLessThanOrEqual(size.h);
    // Escape leaves the note where it was, and the keyboard on its button
    await expect(panel.locator('[data-worktree-notes-dismiss]')).toBeFocused();
    await w.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(badge).toBeFocused();
    expect(await jobsLeft()).toBe(2);
    // Dismiss clears it for both worktrees
    await w.keyboard.press('Enter');
    await expect(panel.locator('[data-worktree-notes-dismiss]')).toBeFocused();
    await w.keyboard.press('Enter');
    await expect(card.locator('[data-worktree-notes]')).toHaveCount(0);
    await expect(card.locator('[data-worktree-job]')).toHaveCount(0);
    await expect.poll(jobsLeft).toBe(0);
  };

  /**
   * The project's own ＋ and ⋯ are always inside its row and can be pressed
   * (issue 2183), down to the narrowest list, and with text 10% wider too, which
   * is more than Linux's fonts add. And the notes button takes nothing from
   * them: they are where they are without it.
   */
  const keepsItsButtons = async (card: Locator): Promise<void> => {
    const w = a!.window;
    const list = card.locator('xpath=ancestor::nav');
    const head = card.locator('[data-project-header]');
    for (const width of [286, 240, 200]) {
      const start = (await list.boundingBox())!.x;
      const grip = (await list.locator('.rail-resize').boundingBox())!;
      await w.mouse.move(grip.x + 2, grip.y + 300);
      await w.mouse.down();
      await w.mouse.move(start + width, grip.y + 300, { steps: 4 });
      await w.mouse.up();
      await expect.poll(async () => Math.round((await list.boundingBox())!.width)).toBe(width);
      for (const wider of [false, true]) {
        const seen = await head.evaluate((el, wide) => {
          // a letter is about 0.55em wide in these fonts, so this is 10% of it
          // (set on the buttons too: they do not inherit it)
          const spaced = [el as HTMLElement, ...el.querySelectorAll('button')];
          for (const x of spaced) x.style.letterSpacing = wide ? '0.055em' : '';
          // on screen first: the list is longer than a short window
          el.scrollIntoView({ block: 'center' });
          const notes = el.querySelector<HTMLElement>('[data-worktree-notes]')!;
          const look = (b: Element) => {
            const edge = el.getBoundingClientRect();
            const r = b.getBoundingClientRect();
            const hit = el.ownerDocument.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            return {
              x: Math.round((r.left - edge.left) * 10) / 10,
              y: Math.round((r.top - edge.top) * 10) / 10,
              inReach: r.right <= edge.right && b.contains(hit),
            };
          };
          const own = () => ({
            plus: look(el.querySelector('[data-project-new-worktree]')!),
            menu: look(el.querySelector('[data-project-menu]')!),
          });
          const shown = { notes: look(notes), own: own() };
          notes.style.display = 'none';
          const without = own();
          notes.style.display = '';
          for (const x of spaced) x.style.letterSpacing = '';
          return { ...shown, without };
        }, wider);
        const as = `${width}px${wider ? ', wider text' : ''}`;
        expect(seen.own, `${as}: ＋ and ⋯ as they are without the notes`).toEqual(seen.without);
        expect(
          [seen.own.plus.inReach, seen.own.menu.inReach, seen.notes.inReach],
          `${as}: ＋, ⋯ and notes inside the row and on top`
        ).toEqual([true, true, true]);
      }
    }
  };

  test('a PM’s worker sessions are its project’s lines; the note is once on the project, whoever works in the worktree', async () => {
    test.setTimeout(150_000);
    const { card, boss } = await openProject('noted-pm', true);
    const w = a!.window;
    await startJob(a!, boss, { words: 'Do two tickets', atOnce: 3 });
    const added = await a!.app.evaluate(
      (_e, caller) =>
        (globalThis as unknown as Seams).__switchboardPm.addItems(caller, {
          items: [
            { id: '1', title: 'One' },
            { id: '2', title: 'Two' },
          ],
        }),
      boss.liveId
    );
    expect(added.ok, added.reason).toBe(true);

    // the lines with a session on them: an item nobody is on yet is a line as well
    const rows = card.locator('[data-project-rows] .rail-row:has([data-rail-open])');
    const one = await start(boss.liveId, { branch: 'feature/one', prompt: 'go', name: 'Ticket one', item: '1' });
    expect(one.ok, one.reason).toBe(true);
    await expect(rows).toHaveCount(1, { timeout: 30_000 });
    // on the project's row, with the branch
    const badge = card.locator('[data-worktree-notes]');
    await expect(badge).toHaveAttribute('title', `${NOTE}\nIn feature/one`, { timeout: 15_000 });
    await expect(card.locator('[data-project-header] [data-worktree-notes]')).toHaveCount(1);
    await expect(badge).toHaveCount(1);
    await expect(card.locator('[data-worktree-job]')).toHaveCount(0);

    // its reviewer works in the same worktree, as in every job: still one button
    const folder = await w.evaluate(async () => (await window.switchboard.projects.jobs())[0].path);
    const review = await start(boss.liveId, { folder, prompt: 'review', name: 'Review one', item: '1', purpose: 'review' });
    expect(review.ok, review.reason).toBe(true);
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await expect(badge).toHaveCount(1);
    await worksOn(w, 'feature/one', 2);
    // the whole project folded: its row says it still
    await card.locator('[data-project-toggle]').click();
    await expect(rows.filter({ visible: true })).toHaveCount(0);
    await expect(badge.filter({ visible: true })).toHaveCount(1);
    await card.locator('[data-project-toggle]').click();

    const two = await start(boss.liveId, { branch: 'feature/two', prompt: 'go', name: 'Ticket two', item: '2' });
    expect(two.ok, two.reason).toBe(true);
    await expect(rows).toHaveCount(3, { timeout: 30_000 });
    await readAndDismissOnHeader(card);
    await expect(rows).toHaveCount(3);
  });

  test('a project with a note keeps its own ＋ and ⋯ in reach, down to the narrowest list', async () => {
    test.setTimeout(150_000);
    const { card, boss } = await openProject('noted-narrow');
    const one = await start(boss.liveId, { branch: 'feature/one', prompt: 'go', name: 'Ticket one' });
    expect(one.ok, one.reason).toBe(true);
    await expect(card.locator('[data-worktree-notes]')).toHaveCount(1, { timeout: 30_000 });
    await keepsItsButtons(card);
  });

  test('a plain session’s own are under it, and the note is on the project', async () => {
    test.setTimeout(150_000);
    const { card, boss } = await openProject('noted-plain');
    const one = await start(boss.liveId, { branch: 'feature/one', prompt: 'go', name: 'Ticket one' });
    expect(one.ok, one.reason).toBe(true);
    const w = a!.window;
    const under = w.locator(`[data-rail-children="${boss.cardId}"] [data-rail-title]`);
    await expect(under).toHaveText(['Ticket one'], { timeout: 30_000 });
    await worksOn(w, 'feature/one', 1, 'Ticket one');
    await expect(card.locator('[data-worktree-notes]')).toHaveAttribute('title', `${NOTE}\nIn feature/one`);
    await expect(card.locator('[data-worktree-job]')).toHaveCount(0);

    const two = await start(boss.liveId, { branch: 'feature/two', prompt: 'go', name: 'Ticket two' });
    expect(two.ok, two.reason).toBe(true);
    await expect(under).toHaveText(['Ticket one', 'Ticket two'], { timeout: 30_000 });
    await worksOn(w, 'feature/two', 1, 'Ticket two');
    await readAndDismissOnHeader(card);
    // dismissing them takes nothing else away
    await worksOn(w, 'feature/two', 1, 'Ticket two');
  });
});
