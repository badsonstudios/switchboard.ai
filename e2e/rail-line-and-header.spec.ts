// Three faults of the Sessions list that only the real app can show (issue 2188):
//
//  1. a real drag: the line shows where the row lands, at its level, in the
//     three looks. Which place that is, for every pair of rows, is a unit test
//     (`SessionsRail.drop-line.test`); this is that it is DRAWN there;
//  2. the heading of a worktree keeps its branch name beside its numbers and its
//     pull request, at any depth and width, with wider text too, and gets a
//     second line for that and for nothing else;
//  3. the counts line of an open project stays inside its card.
//
// The fake AI and no real turns. The links of the nested worktrees are written
// into the saved file by hand, for the reason `rail-tree.spec` gives.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  closeSettings,
  expectSaved,
  launchApp,
  LaunchedApp,
  openSettingsTab,
  pollAsync,
  readWorkspaceFile,
  streamPrompter,
  writeWorkspaceFile,
} from './fixtures/app';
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

  test('the branch name keeps its room at every depth and width, open and folded, in the three looks', async () => {
    test.setTimeout(360_000);
    const BRANCHES = {
      zero: 'feature/2101-a-first-level-box',
      one: 'feature/2102-one-level-further-in',
      two: 'feature/2103-two-levels-further-in',
      three: 'feature/2104-three-levels-further-in',
      plain: 'feature/2105-nothing-to-say',
    };
    const { repo, at } = makeRepo('names', BRANCHES);
    a = await launchApp({ seedFolder: repo, env: ENV });
    await expect(row(a.window, 'names')).toBeVisible({ timeout: 25_000 });
    await openProject(a, repo);
    const boss = await liveOf(a, 'names');
    const made: Record<string, string> = {};
    for (const n of ['one', 'two', 'three']) made[n] = (await start(a, boss.liveId, at(n), `S ${n}`)).cardId;
    const home = a.home;
    type Linked = { id?: string; startedBy?: { cardId: string } };
    const started = (ws: { sessions?: unknown }): Linked[] => ((ws.sessions ?? []) as Linked[]).filter((s) => s.startedBy);
    await expectSaved(home, (ws) => started(ws).length === 3, 'the three links');
    await a.close();
    const ws = readWorkspaceFile(home);
    for (const s of started(ws)) {
      if (s.id === made.two) s.startedBy!.cardId = made.one;
      if (s.id === made.three) s.startedBy!.cardId = made.two;
    }
    writeWorkspaceFile(home, ws);
    a = await launchApp({ home, env: ENV });
    const w = a.window;
    const heads = w.locator('nav [data-worktree-head]');
    await expect(heads).toHaveCount(6, { timeout: 40_000 });
    const depths = (): Promise<string[]> =>
      w.locator('nav [data-project-worktree]').evaluateAll((els) => els.map((e) => e.getAttribute('data-worktree-under-depth') ?? '0').sort());
    await expect.poll(depths, { timeout: 40_000 }).toEqual(['0', '0', '0', '1', '2', '3']);

    // the numbers of the ticket, and a draft pull request, on all but one
    const says = Object.entries(BRANCHES).filter(([n]) => n !== 'plain');
    await a.app.evaluate(
      ({ ipcMain }, list) => {
        const stats = list.map(([folder]) => ({ path: folder, base: 'main', ahead: 12, behind: 3, added: 412, removed: 86, unpushed: 0 }));
        const branches = Object.fromEntries(
          list.map(([, branch], i) => [branch, { number: 7 + i, url: `https://github.com/o/r/pull/${7 + i}`, state: 'OPEN', draft: true }])
        );
        ipcMain.removeHandler('projects:worktreeStats');
        ipcMain.handle('projects:worktreeStats', (_e, projectId: string) => ({ projectId, hasRemote: true, base: 'main', worktrees: stats }));
        ipcMain.removeHandler('projects:worktreePrs');
        ipcMain.handle('projects:worktreePrs', (_e, projectId: string) => ({ projectId, branches }));
      },
      says.map(([n, branch]) => [at(n), branch] as const)
    );
    await w.evaluate(() => void window.dispatchEvent(new Event('focus')));
    await expect(w.locator('nav [data-worktree-pr="draft"]')).toHaveCount(4, { timeout: 15_000 });
    await expect(w.locator('nav [data-worktree-numbers]')).toHaveCount(4);

    /** each heading's faults: a name with too little room, and any part of it outside it or on another */
    const faults = (least: number): Promise<string[]> =>
      heads.evaluateAll((els, min) =>
        els.flatMap((head) => {
          const out: string[] = [];
          const box = head.closest<HTMLElement>('[data-project-worktree]')!;
          const name = head.querySelector<HTMLElement>('[data-worktree-branch]')!;
          const who = `${name.textContent}, level ${box.dataset.worktreeUnderDepth ?? 0}, ${box.dataset.collapsed ? 'folded' : 'open'}`;
          const range = document.createRange();
          // the branch, without the folder that may come after it
          range.selectNodeContents(document.createTreeWalker(name, NodeFilter.SHOW_TEXT).nextNode()!);
          const whole = range.getBoundingClientRect().width;
          const room = name.getBoundingClientRect().width;
          if (room < Math.min(whole, min) - 1) out.push(`${who}: ${room.toFixed(0)} px of ${whole.toFixed(0)}`);
          const edge = head.getBoundingClientRect();
          const parts = [...head.querySelectorAll<HTMLElement>('[data-worktree-branch], [data-worktree-numbers], [data-worktree-pr], [data-worktree-primary], [data-worktree-found], [data-worktree-buttons]')]
            // the buttons of the looks with no boxes lie over the line, and only on hover
            .filter((e) => getComputedStyle(e).opacity !== '0')
            .map((e) => ({ e, r: e.getBoundingClientRect() }))
            .filter(({ r }) => r.width > 0);
          for (const { e, r } of parts) {
            const what = Object.keys(e.dataset)[0];
            if (r.left < edge.left - 0.5 || r.right > edge.right + 0.5) out.push(`${who}: ${what} over the edge`);
            for (const other of parts) {
              if (other.e === e || other.r.left < r.left) continue;
              if (other.r.left < r.right - 0.5 && other.r.top < r.bottom - 2 && other.r.bottom > r.top + 2) out.push(`${who}: ${what} under ${Object.keys(other.e.dataset)[0]}`);
            }
          }
          return out;
        }),
        least
      );
    const toggles = w.locator('nav [data-worktree-toggle]');
    const wrong: string[] = [];
    for (const look of LOOKS) {
      await choose(w, look);
      for (const folded of [false, true]) {
        for (let i = 0; i < 6; i++) {
          const t = toggles.nth(i);
          if (((await t.getAttribute('aria-expanded')) === 'false') !== folded) await t.click();
        }
        await w.mouse.move(700, 400);
        for (const wide of WIDER) {
          const style = wide ? await w.addStyleTag({ content: wider(wide) }) : null;
          for (const px of [286, 240, 200]) {
            await widen(w, px);
            await w.mouse.move(700, 400);
            for (const f of await faults(look === 'boxed' ? 84 : 70)) wrong.push(`${look}, ${px} px, text ${wide}% wider: ${f}`);
            // the pull request goes to the second line with the buttons, and never leaves them there alone
            if (look === 'boxed' && px === 286) {
              const apart = await heads.evaluateAll((els) =>
                els.flatMap((head) => {
                  const [pr, menu] = ['[data-worktree-pr]', '[data-worktree-menu]'].map((q) => head.querySelector(q)?.getBoundingClientRect());
                  return pr && menu && Math.abs(pr.top + pr.height / 2 - menu.top - menu.height / 2) > 6 ? [head.textContent] : [];
                })
              );
              expect(apart, `text ${wide}% wider: a pull request on another line than the buttons`).toEqual([]);
            }
          }
          await style?.evaluate((el) => (el as Element).remove());
        }
      }
    }
    expect(wrong).toEqual([]);

    // a heading with nothing much to say is one line, as it was
    await choose(w, 'boxed');
    await widen(w, 286);
    const line = (branch: string): Promise<number> =>
      heads.filter({ has: w.locator('[data-worktree-branch]', { hasText: branch }) }).locator('[data-worktree-line]').first().evaluate((e) => e.getBoundingClientRect().height);
    for (const branch of ['main', BRANCHES.plain]) expect(await line(branch), branch).toBeLessThan(26);
  });

  test('a heading gets a second line only for its branch name, and that line is a whole one', async () => {
    test.setTimeout(240_000);
    const LONG = 'feature/2106-a-name-with-no-room';
    // two branches named as their folder is, and a short one in a folder with a longer name
    const BRANCHES = { '1': 'heads-wt-1', '2': 'heads-wt-2', '17': 'fix/17-log', long: LONG, deep: 'feature/2107-one-level-in' };
    const { repo, at } = makeRepo('heads', BRANCHES);
    a = await launchApp({ seedFolder: repo, env: ENV });
    const w = a.window;
    await expect(row(w, 'heads')).toBeVisible({ timeout: 25_000 });
    await openProject(a, repo);
    const boss = await liveOf(a, 'heads');
    for (const n of ['2', 'deep']) await start(a, boss.liveId, at(n), `S ${n}`);
    const heads = w.locator('nav [data-worktree-head]');
    await expect(heads).toHaveCount(6, { timeout: 40_000 });
    await a.app.evaluate(
      ({ ipcMain }, { folders, names }) => {
        const pr = (number: number, draft: boolean) => ({ number, url: `https://github.com/o/r/pull/${number}`, state: 'OPEN', draft });
        const stats = folders.map((folder) => ({ path: folder, base: 'main', ahead: 2, behind: 3, added: 0, removed: 0, unpushed: 0 }));
        ipcMain.removeHandler('projects:worktreeStats');
        ipcMain.handle('projects:worktreeStats', (_e, projectId: string) => ({ projectId, hasRemote: true, base: 'main', worktrees: stats }));
        ipcMain.removeHandler('projects:worktreePrs');
        ipcMain.handle('projects:worktreePrs', (_e, projectId: string) => ({
          projectId,
          branches: { [names['1']]: null, [names['2']]: pr(2, true), [names['17']]: pr(17, false), [names.long]: pr(6, true), [names.deep]: pr(7, true) },
        }));
      },
      // nothing to count for the short one: its pull request is all it says
      { folders: ['1', '2', 'long', 'deep'].map(at), names: BRANCHES }
    );
    await w.evaluate(() => void window.dispatchEvent(new Event('focus')));
    await expect(w.locator('nav [data-worktree-pr]')).toHaveCount(5, { timeout: 15_000 });
    await expect(w.locator('nav [data-worktree-numbers]')).toHaveCount(4);

    interface Head {
      branch: string;
      level: string;
      height: number;
      /** how much of the branch there is no room for, in px: from the least bit on it ends in "…" */
      short: number;
      /** what is wrong with its second line */
      second: string[];
    }
    const look = (): Promise<Head[]> =>
      heads.evaluateAll((els) =>
        els.map((head) => {
          const name = head.querySelector<HTMLElement>('[data-worktree-branch]')!;
          const text = document.createTreeWalker(name, NodeFilter.SHOW_TEXT).nextNode()!;
          const range = document.createRange();
          range.selectNodeContents(text);
          const n = name.getBoundingClientRect();
          const parts = [...name.parentElement!.querySelectorAll<HTMLElement>('[data-worktree-numbers], [data-worktree-pr], [data-worktree-primary], [data-worktree-found]')].map((e) => ({ e, r: e.getBoundingClientRect() }));
          const below = parts.filter(({ r }) => r.top > n.bottom - 3).sort((x, y) => x.r.left - y.r.left);
          const second: string[] = [];
          if (below.length > 0) {
            if (!['none', 'normal'].includes(getComputedStyle(below[0].e, '::before').content)) second.push('it starts with a loose dot');
            if (head.closest('nav')!.dataset.listLook === 'tree' && Math.abs(below[0].r.left - n.left) > 1) second.push(`it starts ${(below[0].r.left - n.left).toFixed(0)} px from the name`);
          }
          return {
            branch: text.textContent!,
            level: head.closest<HTMLElement>('[data-project-worktree]')!.dataset.worktreeUnderDepth ?? '0',
            height: name.parentElement!.getBoundingClientRect().height,
            short: range.getBoundingClientRect().width - n.width,
            second,
          };
        })
      );
    // One line whatever it costs the name, as it was before headings could wrap:
    // what a heading is held against. The attributes again and again are for
    // the weight, over the rules of the looks.
    const line = ':is([data-worktree-line], [data-worktree-detail-line])'.repeat(5);
    const name = '[data-worktree-branch]'.repeat(5);
    const oneLine = `${line} { flex-wrap: nowrap !important }
      ${name} { min-inline-size: 0 !important; max-inline-size: none !important }
      ${name}::before { inline-size: 0 !important }
      [data-list-look='column'] ${name} { flex: 0 1 auto !important }
      ${'[data-worktree-end]'.repeat(5)} { display: contents !important }`;
    // a shorter list may lose its scrollbar, and its width is what is measured
    await w.addStyleTag({ content: 'nav .rail-scroll { overflow-y: scroll !important }' });
    const width = (): Promise<number> => w.locator('nav .rail-scroll').evaluate((el) => el.clientWidth);
    // the browser's own steps are of 1/64 px
    const whole = (h: Head): boolean => h.short < 0.02;
    const wrong: string[] = [];
    let wrapped = 0;
    for (const which of LOOKS) {
      await choose(w, which);
      for (const wide of WIDER) {
        const style = wide ? await w.addStyleTag({ content: wider(wide) }) : null;
        // Where a name just fits depends on the fonts, so with the plain text this
        // goes past that place in small steps, whatever the fonts are
        for (const px of wide ? [286, 270, 330, 245] : [286, 262, 270, 278, 294, 302, 310, 318, 330, 245]) {
          await widen(w, px);
          await w.mouse.move(700, 400);
          // a list of 240 px or less has a layout of its own, with two lines of old
          const narrow = await w.locator('nav .rail-scroll').evaluate((el) => {
            const cs = getComputedStyle(el);
            return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) <= 240;
          });
          if (px > 280 || px === 245) expect(narrow, `${px} px`).toBe(px === 245);
          const now = await look();
          const wideNow = await width();
          const flat = await w.addStyleTag({ content: oneLine });
          const was = await look();
          expect(await width()).toBe(wideNow);
          await flat.evaluate((el) => (el as Element).remove());
          now.forEach((h, i) => {
            const where = `${which}, ${px} px, text ${wide}% wider: ${h.branch}, level ${h.level}`;
            const more = h.height > was[i].height + 1;
            if (more && !narrow) wrapped++;
            if (more && !narrow && whole(was[i])) wrong.push(`${where}: ${h.height} px high, and its name was whole at ${was[i].height} (${was[i].short.toFixed(3)} px short)`);
            for (const s of h.second) wrong.push(`${where}: a second line, and ${s}`);
          });
          // the three that were seen: they have room, so this says something of them
          if (px === 330 && wide < 20) {
            const seen = which === 'boxed' ? ['fix/17-log'] : which === 'tree' ? ['heads-wt-2'] : ['heads-wt-1'];
            for (const b of seen) expect(whole(was.find((h) => h.branch === b)!), `${which}, text ${wide}% wider: ${b}`).toBe(true);
            expect(now.find((h) => h.branch === 'heads-wt-2')!.level).toBe('1');
          }
        }
        await style?.evaluate((el) => (el as Element).remove());
      }
    }
    expect(wrong).toEqual([]);
    // or this has said nothing of a second line
    expect(wrapped).toBeGreaterThan(3);
  });

  test('the counts of an open project whose sessions have subagents stay inside its card, at any width', async () => {
    test.setTimeout(150_000);
    const { repo, at } = makeRepo('counts', { alpha: 'feat/alpha', beta: 'feat/beta' });
    a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    await expect(row(w, 'counts')).toBeVisible({ timeout: 25_000 });
    await openProject(a, repo);
    await streamPrompter(a)('counts', `!workers 120 ${at('alpha')} ${at('beta')} -`);
    const header = w.locator('[data-project-header]');
    await expect(header.locator('[data-worker-count="working"]')).toHaveText('3 working', { timeout: 20_000 });
    // ...and as it says it once some have ended: every word it has, in one line
    await header.locator('[data-project-workers]').evaluate((el) => {
      const one = el.querySelector('[data-worker-count]')!;
      for (const word of ['2 done', '1 failed']) (el.appendChild(one.cloneNode(true)) as HTMLElement).textContent = word;
    });
    const out = (): Promise<string[]> =>
      header.evaluate((el) => {
        const edge = el.getBoundingClientRect();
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
