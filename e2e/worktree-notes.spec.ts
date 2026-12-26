// What was skipped when a worktree was made, on the project card (issue 2175),
// in the real app.
//
// A project whose copy list names a file its main folder does not have, and a
// session that starts two workers in worktrees switchboard builds. Each worker
// is drawn once: the note about the file is a button on the first one's row or
// box, and one button on the project's header once two of them say it. It used
// to be a card per worktree, which read as every worktree listed twice.
//
// Only the real app can show this: the build is main's, on a real repo, and
// the note has to find the worktree git lists by git's own spelling of its
// folder. The same for a PM session (rows under it) and a plain one (boxes).
import { test, expect, Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, pollAsync } from './fixtures/app';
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

  /** both workers say the same: once, on the header; read and dismissed there by keyboard alone */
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
   * The box's own ⊕ and ⋯ are always inside it and can be pressed (issue 2183):
   * folded and open, with few and many numbers and a pull request in the
   * header, down to the narrowest list, and with text 10% wider too, which
   * is more than Linux's fonts add. And the notes button takes nothing from
   * them: they are where they are without it.
   * The numbers and the pull request are given to the window in main's place:
   * what is measured is the layout, and this repo has no GitHub.
   */
  const keepsItsButtons = async (box: Locator): Promise<void> => {
    const w = a!.window;
    const list = box.locator('xpath=ancestor::nav');
    const folder = (await box.getAttribute('data-project-worktree'))!;
    const url = 'https://github.com/o/r/pull/7';
    const few = { ahead: 1, behind: 0, added: 5, removed: 1 };
    const many = { ahead: 128, behind: 36, added: 13400, removed: 3380 };
    const draft = { number: 7, url, state: 'OPEN', draft: true };
    for (const [pr, counts] of [[null, few], [null, many], [draft, few], [draft, many]] as const) {
      await a!.app.evaluate(
        ({ ipcMain }, [at, label, n]) => {
          const numbers = { path: at, base: 'main', ...n, unpushed: null };
          ipcMain.removeHandler('projects:worktreeStats');
          ipcMain.handle('projects:worktreeStats', (_e, projectId: string) => ({
            projectId,
            hasRemote: true,
            base: 'main',
            worktrees: [numbers],
          }));
          ipcMain.removeHandler('projects:worktreePrs');
          ipcMain.handle('projects:worktreePrs', (_e, projectId: string) => ({ projectId, branches: { 'feature/one': label } }));
        },
        [folder, pr, counts] as const
      );
      // coming back to the window is when it asks for both
      await w.evaluate(() => void window.dispatchEvent(new Event('focus')));
      await expect(box.locator('[data-worktree-numbers]')).toContainText(String(counts.added), { timeout: 15_000 });
      await expect(box.locator('[data-worktree-pr]')).toHaveText(pr ? 'PR draft' : 'no PR', { timeout: 15_000 });
      for (const width of [286, 240, 200]) {
        const start = (await list.boundingBox())!.x;
        const grip = (await list.locator('.rail-resize').boundingBox())!;
        await w.mouse.move(grip.x + 2, grip.y + 300);
        await w.mouse.down();
        await w.mouse.move(start + width, grip.y + 300, { steps: 4 });
        await w.mouse.up();
        await expect.poll(async () => Math.round((await list.boundingBox())!.width)).toBe(width);
        const toggle = box.locator('[data-worktree-toggle]');
        const first = (await toggle.getAttribute('aria-expanded')) === 'true';
        for (const open of [first, !first]) {
          const at = `${width}px, ${pr ? 'PR draft' : 'no PR'}, +${counts.added}, ${open ? 'open' : 'folded'}`;
          await expect(toggle, at).toHaveAttribute('aria-expanded', String(open));
          for (const wider of [false, true]) {
            const seen = await box.evaluate((el, wide) => {
              // a letter is about 0.55em wide in these fonts, so this is 10% of it
              const head = el.querySelector<HTMLElement>('[data-worktree-head]')!;
              // (set on the buttons too: they do not inherit it)
              const spaced = [head, ...head.querySelectorAll('button')];
              for (const x of spaced) x.style.letterSpacing = wide ? '0.055em' : '';
              // on screen first: the list is longer than a short window
              head.scrollIntoView({ block: 'center' });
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
                plus: look(el.querySelector('[data-worktree-new-session]')!),
                menu: look(el.querySelector('[data-worktree-menu]')!),
              });
              const middle = (sel: string) => {
                const r = el.querySelector(sel)!.getBoundingClientRect();
                return (r.top + r.bottom) / 2;
              };
              const oneLine = Math.abs(middle('[data-worktree-pr]') - middle('[data-worktree-menu]')) < 6;
              const shown = { notes: look(notes), own: own(), oneLine };
              notes.style.display = 'none';
              const without = own();
              notes.style.display = '';
              for (const x of spaced) x.style.letterSpacing = '';
              return { ...shown, without };
            }, wider);
            const as = `${at}${wider ? ', wider text' : ''}`;
            expect(seen.own, `${as}: ⊕ and ⋯ as they are without the notes`).toEqual(seen.without);
            expect(
              [seen.own.plus.inReach, seen.own.menu.inReach, seen.notes.inReach],
              `${as}: ⊕, ⋯ and notes inside the box and on top`
            ).toEqual([true, true, true]);
            // at the list's usual width the pull request does not take a line of its own
            if (width === 286) expect(seen.oneLine, `${as}: one line`).toBe(true);
          }
          await toggle.click();
        }
      }
    }
  };

  test('a PM session’s workers are its rows and nothing else; the note is on the row, then once on the project', async () => {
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

    const rows = card.locator('[data-pm-workers] .rail-row');
    const one = await start(boss.liveId, { branch: 'feature/one', prompt: 'go', name: 'Ticket one', item: '1' });
    expect(one.ok, one.reason).toBe(true);
    await expect(rows).toHaveCount(1, { timeout: 30_000 });
    const badge = rows.locator('[data-worktree-notes]');
    await expect(badge).toHaveAttribute('title', NOTE, { timeout: 15_000 });
    await expect(card.locator('[data-worktree-job]')).toHaveCount(0);
    // under the name and the state's word, never on top of them
    const word = (await rows.locator('[data-rail-state]').boundingBox())!;
    expect((await badge.boundingBox())!.y).toBeGreaterThanOrEqual(word.y + word.height);

    // its reviewer works in the same worktree, as in every job: still one button
    const folder = await w.evaluate(async () => (await window.switchboard.projects.jobs())[0].path);
    const review = await start(boss.liveId, { folder, prompt: 'review', name: 'Review one', item: '1', purpose: 'review' });
    expect(review.ok, review.reason).toBe(true);
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await expect(card.locator('[data-worktree-notes]')).toHaveCount(1);
    // the workers folded away, it is on the PM session's own row, with the branch
    await card.locator('[data-pm-fold]').click();
    await expect(rows).toHaveCount(0);
    await expect(card.locator('[data-pm="true"] [data-worktree-notes]')).toHaveAttribute(
      'title',
      `${NOTE}\nIn feature/one`
    );
    await card.locator('[data-pm-fold]').click();
    await expect(badge).toHaveCount(1);

    const two = await start(boss.liveId, { branch: 'feature/two', prompt: 'go', name: 'Ticket two', item: '2' });
    expect(two.ok, two.reason).toBe(true);
    await expect(rows).toHaveCount(3, { timeout: 30_000 });
    // no box for either: the PM session's own is the only one
    await expect(card.locator('[data-project-worktree]')).toHaveCount(1);
    await readAndDismissOnHeader(card);
    await expect(rows).toHaveCount(3);
  });

  test('a box with a note keeps its own ⊕ and ⋯ in reach, down to the narrowest list', async () => {
    test.setTimeout(150_000);
    const { card, boss } = await openProject('noted-narrow');
    const w = a!.window;
    const one = await start(boss.liveId, { branch: 'feature/one', prompt: 'go', name: 'Ticket one' });
    expect(one.ok, one.reason).toBe(true);
    const box = card.locator('[data-project-worktree][data-worktree-kind="linked"]');
    await expect(box.locator('[data-worktree-notes]')).toHaveCount(1, { timeout: 30_000 });
    // hung off its starter's box, so indented
    await expect(box).toHaveAttribute('data-worktree-under', /.+/);
    await keepsItsButtons(box);
    // its starter closed: a box of the full width
    await w.evaluate((id) => window.switchboard.sessions.closeCard(id), boss.cardId);
    await expect(box).not.toHaveAttribute('data-worktree-under', /.*/, { timeout: 15_000 });
    await expect(box.locator('[data-worktree-notes]')).toHaveCount(1);
    await keepsItsButtons(box);
  });

  test('a plain session’s workers are a box each and nothing else; the note is on the box, then once on the project', async () => {
    test.setTimeout(150_000);
    const { card, boss } = await openProject('noted-plain');
    const boxes = card.locator('[data-project-worktree][data-worktree-kind="linked"]');
    const one = await start(boss.liveId, { branch: 'feature/one', prompt: 'go', name: 'Ticket one' });
    expect(one.ok, one.reason).toBe(true);
    await expect(boxes.locator('[data-worktree-session-name]')).toHaveText('Ticket one', { timeout: 30_000 });
    await expect(boxes.locator('[data-worktree-notes]')).toHaveAttribute('title', NOTE);
    await expect(card.locator('[data-worktree-job]')).toHaveCount(0);

    const two = await start(boss.liveId, { branch: 'feature/two', prompt: 'go', name: 'Ticket two' });
    expect(two.ok, two.reason).toBe(true);
    await expect(boxes.locator('[data-worktree-session-name]')).toHaveCount(2, { timeout: 30_000 });
    await expect(boxes).toHaveCount(2);
    await readAndDismissOnHeader(card);
    await expect(boxes).toHaveCount(2);
  });
});
