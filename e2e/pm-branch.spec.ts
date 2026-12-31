// A PM works on the branch it is on (issue 2355), in the real app: two PMs of one
// project, on two branches, one of them in a worktree + PM made for it. Each
// starts a worker session from its own branch.
//
// What a start is given, what the PM is told and what is refused are held against
// a real git in `src/main/pm/pm-branch.test.ts`. What only the app can show: that
// + PM makes the worktree and puts a PM in it that has not started; that the
// folders the worker sessions run in have the work of the right branch and not of
// the other; that the item's details say so; and that a branch switched under a
// PM is heard of before anything is started from it. And that `merge_item` (issue
// 2413) is the app's own merge, in the PM's folder.
//
// Throwaway repositories, a remote that is a folder, and the fake AI. It calls no
// tools, so what a PM does with a message is played through the production
// handlers, as `fixtures/pm-job.ts` says.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, type LaunchedApp, pollAsync, tempProjectFolder } from './fixtures/app';
import { startJob } from './fixtures/pm-job';
import { teardown } from './fixtures/stream-session';
import { openProject, project, row } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();

interface Card {
  cardId: string;
  title: string;
  folder?: string;
  liveId?: string;
  notStarted?: true;
}
interface Live {
  cardId: string;
  liveId: string;
}
interface Answer {
  ok: boolean;
  reason?: string;
  value?: { folder?: string; from?: { base?: string; own?: string }; text?: string };
}
const cards = (w: Page): Promise<Card[]> => w.evaluate(() => window.switchboard.sessions.cards());
const named = async (w: Page, title: string): Promise<Card | undefined> => (await cards(w)).find((c) => c.title === title);
const says = (w: Page, title: string): Locator => w.getByRole('region', { name: `Conversation — ${title}` });
const live = (w: Page, title: string): Promise<Live> =>
  pollAsync(async () => {
    const c = await named(w, title);
    return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
  }, `no live session for "${title}"`);

/** a repository with a remote, and two branches beside main with a file of their own */
function shop(): { repo: string; docs: string } {
  const base = fs.realpathSync.native(tempProjectFolder());
  const remote = path.join(base, 'remote.git');
  const repo = path.join(base, 'shop');
  fs.mkdirSync(repo);
  const commit = (name: string): void => {
    fs.writeFileSync(path.join(repo, `${name}.txt`), `${name}\n`);
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', name);
  };
  git(base, 'init', '-q', '--bare', '-b', 'main', remote);
  git(repo, 'init', '-q', '-b', 'main');
  commit('main');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  for (const branch of ['docs', 'release/2']) {
    git(repo, 'checkout', '-q', '-b', branch, 'main');
    commit(branch.replace('/', '-'));
    git(repo, 'push', '-q', '-u', 'origin', branch);
  }
  git(repo, 'checkout', '-q', 'main');
  // the one is worked on here already, the other only a colleague has
  git(repo, 'branch', '-D', 'release/2');
  const docs = path.join(base, 'wt-docs');
  git(repo, 'worktree', 'add', '-q', docs, 'docs');
  return { repo, docs };
}

test.describe('a PM on a branch of its own (issue 2355)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('two PMs, two branches: + PM makes the worktree, and each starts its worker session from its own', async () => {
    test.setTimeout(180_000);
    const { repo, docs } = shop();
    a = await launchApp({
      seedFolder: tempProjectFolder(),
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' },
    });
    const app = a;
    const w = a.window;
    await expect(w.locator('nav .rail-row')).toHaveCount(1, { timeout: 25_000 });
    await openProject(a, repo);

    // ── + PM, in the worktree that is there ──────────────────────────────────
    const dialog = w.getByTestId('new-pm');
    const addPm = async (name: string): Promise<void> => {
      await project(w, 'shop').locator('[data-project-menu]').click();
      await w.locator('[data-group-menu-item="add-pm"]').click();
      await dialog.locator('[data-new-pm-name]').fill(name);
    };
    await addPm('Docs');
    await dialog.locator('[data-new-pm-folder]').selectOption({ label: 'docs' });
    await dialog.locator('[data-new-pm-add]').click();
    await expect(dialog).toHaveCount(0);
    await expect(row(w, 'Docs')).toBeVisible({ timeout: 15_000 });

    // ── + PM on a branch that has no folder here: it is made, and no session starts in it ──
    await addPm('Release');
    await dialog.locator('[data-new-pm-folder]').selectOption({ label: 'A new worktree for a branch…' });
    const add = dialog.locator('[data-new-pm-add]');
    await expect(add).toBeDisabled();
    await dialog.locator('[data-new-pm-branch]').fill('docs');
    await expect(dialog.locator('[data-new-pm-plan]')).toContainText('checked out in another folder already', { timeout: 15_000 });
    await expect(add).toBeDisabled();
    await dialog.locator('[data-new-pm-branch]').fill('release/2');
    await expect(dialog.locator('[data-new-pm-plan]')).toContainText('Fetches origin/release/2');
    await add.click();
    await expect(dialog).toHaveCount(0);
    await expect(row(w, 'Release')).toBeVisible({ timeout: 30_000 });
    const made = (await named(w, 'Release'))!;
    expect(made).toMatchObject({ notStarted: true });
    const tree = made.folder!;
    expect(git(tree, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('release/2');
    expect(fs.existsSync(path.join(tree, 'release-2.txt'))).toBe(true);
    // the one it was opened with, the project's own PM and these two
    expect((await cards(w)).length).toBe(4);
    // and its folder is not offered to be cleaned up: somebody is in it
    await project(w, 'shop').locator('[data-project-menu]').click();
    await w.locator('[data-group-menu-item="cleanup-worktrees"]').click();
    const cleanup = w.getByTestId('cleanup-worktrees-dialog');
    const listed = cleanup.locator('[data-cleanup-worktree]').filter({ hasText: 'release/2' });
    await expect(listed).toHaveAttribute('data-cleanup-state', 'sessions', { timeout: 20_000 });
    await w.keyboard.press('Escape');
    await expect(cleanup).toHaveCount(0);

    // ── each is written to, and starts a worker session ──────────────────────
    const begin = async (title: string): Promise<Live> => {
      await row(w, title).locator('[data-rail-title]').click();
      const first = w.locator('[data-pm-first]');
      await first.locator('textarea').fill(`Work for ${title}`);
      await first.locator('[data-pm-first-send]').click();
      const pm = await live(w, title);
      await expect(says(w, title)).toContainText(`Work for ${title}`, { timeout: 25_000 });
      // it knows its branch without a word of it in the conversation
      await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!system-prompt'), pm.liveId);
      return pm;
    };
    const start = (pm: Live, input: Record<string, unknown>): Promise<Answer> =>
      app.app.evaluate(
        (_e, [from, i]) =>
          (globalThis as unknown as { __switchboardStartSession: (c: string, i: Record<string, unknown>) => Promise<Answer> }).__switchboardStartSession(from, i),
        [pm.liveId, input] as const
      );
    const addItem = async (pm: Live, id: string): Promise<void> => {
      const r = await app.app.evaluate(
        (_e, [from, item]) =>
          (globalThis as unknown as { __switchboardPm: { addItems: (c: string, i: unknown) => Answer } }).__switchboardPm.addItems(from, {
            items: [{ id: item, title: `Ticket ${item}` }],
          }),
        [pm.liveId, id] as const
      );
      expect(r.ok, r.reason).toBe(true);
    };
    const pms: Record<string, Live> = {};
    const folders: Record<string, string> = {};
    for (const [title, branch, mine, other, item] of [
      ['Docs', 'docs', 'docs.txt', 'release-2.txt', '#1'],
      ['Release', 'release/2', 'release-2.txt', 'docs.txt', '#2'],
    ]) {
      const pm = (pms[title] = await begin(title));
      await expect(says(w, title)).toContainText(`You work on a branch of your own: "${branch}"`, { timeout: 25_000 });
      await startJob(app, pm, { words: `Work for ${title}` });
      await addItem(pm, item);
      const r = await start(pm, { branch: `feat/${title.toLowerCase()}`, prompt: 'Do it', name: `W-${title}`, item });
      expect(r.ok, r.reason).toBe(true);
      expect(r.value!.from).toMatchObject({ base: `origin/${branch}`, own: branch });
      await live(w, `W-${title}`);
      const at = (folders[title] = r.value!.folder!);
      expect(fs.existsSync(path.join(at, mine)), `${title}: has the work of its own branch`).toBe(true);
      expect(fs.existsSync(path.join(at, other)), `${title}: has nothing of the other’s`).toBe(false);
      expect(git(at, 'rev-parse', 'HEAD')).toBe(git(repo, 'rev-parse', `origin/${branch}`));
    }

    // ── the item's details say where it came from and where it goes ──────────
    await row(w, 'Release').locator('[data-rail-title]').click();
    await w.locator('[data-vtab="pm-board"]:visible').click();
    const board = w.locator('[data-pm-board]:visible');
    await board.locator('[data-pm-row="#2"] [data-pm-details]').click();
    const details = board.locator('[data-pm-details-of="#2"]');
    await expect(details.locator('[data-pm-details-from]')).toHaveText('Started from origin/release/2');
    await expect(details.locator('[data-pm-details-into]')).toHaveText('Its pull request goes into release/2');

    // ── the branch is switched under a PM: it hears of it before anything starts ──
    git(docs, 'checkout', '-q', '-b', 'docs-next');
    await addItem(pms.Docs, '#3');
    const next = { branch: 'feat/next', prompt: 'Do it', name: 'W-next', item: '#3' };
    const refused = await start(pms.Docs, next);
    expect(refused.ok).toBe(false);
    expect(refused.reason).toContain('docs-next');
    expect((await cards(w)).some((c) => c.title === 'W-next')).toBe(false);

    // ── a finished item is merged on this computer, with the app's look first ──
    const merge = (): Promise<Answer> =>
      app.app.evaluate(
        (_e, from) =>
          (globalThis as unknown as { __switchboardPm: { mergeItem: (c: string, i: unknown) => Promise<Answer> } }).__switchboardPm.mergeItem(from, { item: '#2' }),
        pms.Release.liveId
      );
    fs.writeFileSync(path.join(folders.Release, 'local.cfg'), 'theirs\n');
    git(folders.Release, 'add', 'local.cfg');
    git(folders.Release, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'work');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    const byPr = await merge();
    expect(byPr.reason).toContain('the merge policy of this job is a pull request');
    git(repo, 'remote', 'remove', 'origin');
    fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), 'local.cfg\n');
    fs.writeFileSync(path.join(tree, 'local.cfg'), 'mine\n');
    const inTheWay = await merge();
    expect(inTheWay.ok).toBe(false);
    expect(inTheWay.reason).toContain('\n- local.cfg\n');
    expect(fs.readFileSync(path.join(tree, 'local.cfg'), 'utf8')).toBe('mine\n');
    fs.rmSync(path.join(tree, 'local.cfg'));
    const merged = await merge();
    expect(merged.ok, merged.reason).toBe(true);
    expect(merged.value!.text).toMatch(/"feat\/release" of item #2, at commit \w{12}, is merged into "release\/2"/);
    expect(git(tree, 'log', '--format=%s', '-1')).toBe("Merge branch 'feat/release' into release/2");
    expect(fs.readFileSync(path.join(tree, 'local.cfg'), 'utf8').trim()).toBe('theirs');
  });
});
