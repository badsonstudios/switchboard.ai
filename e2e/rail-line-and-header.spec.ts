// Two faults of the Sessions list that only the real app can show (issue 2188):
//
//  1. a real drag: the line shows where the row lands, at its level, in the
//     three looks. Which place that is, for every pair of rows, is a unit test
//     (`SessionsRail.drop-line.test`); this is that it is DRAWN there;
//  2. the counts line of an open project stays inside its card.
//
// The fake AI and no real turns.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  closeSettings,
  launchApp,
  LaunchedApp,
  openSettingsTab,
  pollAsync,
  streamPrompter,
} from './fixtures/app';
import { makePm } from './fixtures/pm-job';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

const LOOKS = ['boxed', 'tree', 'column'] as const;
const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' };
/** what the text is made wider by: a letter is about 0.55em wide in these fonts (as in `list-look.spec`) */
const WIDER = [0, 10, 20];
const wider = (percent: number): string => `nav, nav * { letter-spacing: ${(percent * 0.0055).toFixed(4)}em !important }`;

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};
function makeRepo(name: string, trees: Record<string, string>): { repo: string; at: (n: string) => string } {
  const base = fs.realpathSync.native(tempProjectFolder());
  const repo = path.join(base, name);
  const at = (n: string): string => path.join(base, `${name}-wt-${n}`);
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  for (const [n, branch] of Object.entries(trees)) git(repo, 'worktree', 'add', '-q', '-b', branch, at(n));
  return { repo, at };
}

const rail = (w: Page): Locator => w.locator('nav');
const row = (w: Page, title: string): Locator =>
  w.locator('nav .rail-row').filter({ has: w.locator('[data-rail-title]').getByText(title, { exact: true }) });
const titles = (w: Page): Promise<string[]> => w.locator('nav .rail-row [data-rail-title]').allTextContents();

async function choose(w: Page, look: string): Promise<void> {
  const dialog = await openSettingsTab(w, 'appearance');
  await dialog.locator(`[data-list-look-option="${look}"]`).check();
  await expect(rail(w)).toHaveAttribute('data-list-look', look);
  await closeSettings(w);
}
/** the list as wide as this, by its own handle */
async function widen(w: Page, to: number): Promise<void> {
  const nav = (await rail(w).boundingBox())!;
  const handle = (await w.getByTitle('Drag to resize the rail').boundingBox())!;
  const y = handle.y + handle.height / 2;
  await w.mouse.move(handle.x + handle.width / 2, y);
  await w.mouse.down();
  await w.mouse.move(nav.x + to, y, { steps: 8 });
  await w.mouse.up();
  await expect.poll(async () => Math.round((await rail(w).boundingBox())!.width)).toBe(to);
}
async function pickFolder(a: LaunchedApp, dir: string): Promise<void> {
  await a.app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
  }, dir);
}
async function openProject(a: LaunchedApp, repo: string): Promise<void> {
  const w = a.window;
  await pickFolder(a, repo);
  await w.locator('[data-rail-open-project]').click();
  const dlg = w.getByTestId('open-project-dialog');
  await dlg.locator('[data-open-project-browse]').click();
  await expect(dlg.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
  await dlg.locator('[data-open-project-ok]').click();
  await expect(dlg).toBeHidden();
  await expect(w.locator('[data-project-card]')).toBeVisible({ timeout: 15_000 });
}

interface Live {
  cardId: string;
  liveId: string;
}
const liveOf = (a: LaunchedApp, title: string): Promise<Live> =>
  pollAsync(async () => {
    const cards = (await a.window.evaluate(() => window.switchboard.sessions.cards())) as Array<{ cardId: string; title: string; liveId?: string }>;
    const c = cards.find((x) => x.title === title);
    return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
  }, `no live session for "${title}"`);
async function start(a: LaunchedApp, from: string, folder: string, name: string): Promise<Live> {
  const r = await a.app.evaluate(
    (_e, [id, input]) =>
      (globalThis as unknown as { __switchboardStartAsBefore: (c: string, i: Record<string, unknown>) => Promise<{ ok: boolean; reason?: string }> }).__switchboardStartAsBefore(id, input),
    [from, { folder, name, prompt: 'go' }] as const
  );
  expect(r.ok, r.reason).toBe(true);
  return liveOf(a, name);
}

test.describe('the Sessions list: the drop line and the headings (issue 2188)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('a real drag: the line is where the row lands, at its level, in the three looks', async () => {
    test.setTimeout(240_000);
    // no project: boss in one folder, the two it started in another, and two more
    const { repo, at } = makeRepo('boss', { kids: 'kids' });
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    await expect(row(w, 'boss')).toBeVisible({ timeout: 25_000 });
    const boss = await liveOf(a, 'boss');
    await start(a, boss.liveId, at('kids'), 'kid a');
    await start(a, boss.liveId, at('kids'), 'kid b');
    const [x, y] = [tempProjectFolder(), tempProjectFolder()];
    for (const dir of [x, y]) {
      await pickFolder(a, dir);
      await w.getByRole('button', { name: '+ session' }).click();
      await expect(row(w, path.basename(dir))).toBeVisible({ timeout: 25_000 });
    }
    const [X, Y] = [path.basename(x), path.basename(y)];

    const box = async (t: string) => (await row(w, t).boundingBox())!;
    /** pick a row up, hold it over a half of another, and say where the line is before it is let go */
    const drag = async (from: string, on: string, half: 'upper' | 'lower'): Promise<{ y: number; x: number }> => {
      const f = await box(from);
      await w.mouse.move(f.x + f.width / 2, f.y + f.height / 2);
      await w.mouse.down();
      await w.mouse.move(f.x + f.width / 2 + 4, f.y + f.height / 2 + 8, { steps: 4 });
      const t = await box(on);
      const to = half === 'upper' ? t.y + 4 : t.y + t.height - 4;
      await w.mouse.move(t.x + t.width / 2, to, { steps: 12 });
      // a browser repeats dragover while the pointer rests; Playwright sends one per move
      await w.mouse.move(t.x + t.width / 2 + 1, to);
      const line = w.locator('nav [data-drop-line]');
      await expect(line).toHaveCount(1);
      const l = (await line.boundingBox())!;
      expect(l.height).toBeCloseTo(2, 0);
      return { y: l.y + l.height / 2, x: l.x };
    };
    const drop = async (expected: string[]): Promise<void> => {
      await w.mouse.up();
      await expect.poll(() => titles(w)).toEqual(expected);
      await expect(w.locator('nav [data-drop-line]')).toHaveCount(0);
      await w.mouse.move(700, 400);
    };
    /** between this row and the one after it */
    const under = async (l: { y: number }, t: string): Promise<void> => {
      const b = await box(t);
      expect(Math.abs(l.y - (b.y + b.height)), `the line is ${l.y}, ${t} ends at ${b.y + b.height}`).toBeLessThan(6);
    };
    const over = async (l: { y: number }, t: string): Promise<void> => {
      const b = await box(t);
      expect(Math.abs(l.y - b.y), `the line is ${l.y}, ${t} begins at ${b.y}`).toBeLessThan(6);
    };

    for (const look of LOOKS) {
      await test.step(look, async () => {
        await choose(w, look);
        await expect.poll(() => titles(w)).toEqual(['boss', 'kid a', 'kid b', X, Y]);
        // the first of the ticket: out of its starter's tree, it goes to the end of it
        let l = await drag('kid a', X, 'lower');
        await under(l, 'kid b');
        const kids = l.x;
        await drop(['boss', 'kid b', 'kid a', X, Y]);
        // the second: over its starter, it goes to the front of the tree
        l = await drag('kid a', 'boss', 'upper');
        await over(l, 'kid b');
        expect(l.x).toBeCloseTo(kids, 0);
        await drop(['boss', 'kid a', 'kid b', X, Y]);
        // between a starter and its first session there is no place for a third:
        // it goes past the last of them, and the line is as far out as it will be
        l = await drag(Y, 'boss', 'lower');
        await under(l, 'kid b');
        expect(kids - l.x).toBeGreaterThan(8);
        await drop(['boss', 'kid a', 'kid b', Y, X]);
        await drag(X, Y, 'upper');
        await drop(['boss', 'kid a', 'kid b', X, Y]);
      });
    }
  });

  test('what a PM’s row says of its helpers stays inside its project’s card, at any width', async () => {
    test.setTimeout(150_000);
    const { repo, at } = makeRepo('counts', { alpha: 'feat/alpha', beta: 'feat/beta' });
    a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_PM: '1' } });
    const w = a.window;
    await expect(row(w, 'counts')).toBeVisible({ timeout: 25_000 });
    // the project's PM, once the folder is a project
    await makePm(a, (await liveOf(a, 'counts')).cardId);
    await openProject(a, repo);
    await streamPrompter(a)('counts', `!workers 120 ${at('alpha')} ${at('beta')} -`);
    const pm = w.locator('[data-project-card] .rail-row[data-pm="true"]');
    await expect(pm.locator('[data-worker-count="working"]')).toHaveText('3 working', { timeout: 20_000 });
    // ...and as it says it once some have ended: every word it has, in one line
    await pm.locator('[data-helpers-toggle]').evaluate((el) => {
      const one = el.querySelector('[data-worker-count]')!;
      for (const word of ['2 done', '1 failed']) (el.appendChild(one.cloneNode(true)) as HTMLElement).textContent = word;
    });
    const out = (): Promise<string[]> =>
      pm.evaluate((el) => {
        const edge = el.closest('[data-project-card]')!.getBoundingClientRect();
        const found: string[] = [];
        for (const part of el.querySelectorAll<HTMLElement>('*')) {
          const range = document.createRange();
          range.selectNodeContents(part);
          for (const r of range.getClientRects()) if (r.right > edge.right + 0.5) found.push(`"${part.textContent}" by ${(r.right - edge.right).toFixed(1)}`);
        }
        return found;
      });
    const wrong: string[] = [];
    for (const look of LOOKS) {
      await choose(w, look);
      for (const wide of WIDER) {
        const style = wide ? await w.addStyleTag({ content: wider(wide) }) : null;
        for (const px of [400, 286, 240, 200]) {
          await widen(w, px);
          for (const f of await out()) wrong.push(`${look}, ${px} px, text ${wide}% wider: ${f}`);
        }
        await style?.evaluate((el) => (el as Element).remove());
      }
    }
    expect(wrong).toEqual([]);
  });
});
