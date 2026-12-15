// Issue 1609 — a whole reply folds under its prompt.
//
// What a reply is, what its row counts and when it may fold are unit tested in
// `lib/reply-folds.test.ts`; the wiring (find opens a folded reply, a held
// approval opens the latest, the fold is kept per card) in
// `FeedView.reply-folds.test.tsx`. What is left for the real app is what jsdom
// cannot see: the control is really hidden until the prompt is hovered (or the
// keyboard is on it), a folded reply really takes one row, and find, driven the
// way a person drives it, opens a folded reply to show its match.
//
// AT THE CI WINDOW'S SIZE. Windows CI opens the window about 1008 wide and
// Linux CI's is the shortest, so the window is asked for at 1008 x 700 and the
// size it actually got is read back rather than assumed.
//
// ⚠️ CLICKS ON EARLIER PROMPTS ARE MADE THE WAY #1983 SAYS. A conversation that
// follows its tail snaps back to the tail after a scroll with no gesture behind
// it, which is what Playwright's own scroll-into-view is. So the feed is hovered
// and scrolled with a real wheel, and the control is waited for in the viewport
// before it is touched: `bringIntoView` below, after `openTurn` in
// `dispatch.spec.ts`.
import { test, expect, Page, Locator } from '@playwright/test';
import path from 'path';
import { launchApp, LaunchedApp, pollAsync, streamPrompter, tempProjectFolder, onTestDisplay } from './fixtures/app';

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

interface Block {
  seq: number;
  kind: string;
  sidechain: boolean;
  text?: string;
  turnId?: string;
  tool?: {
    name: string;
    category: string;
    summary: string;
    out?: string;
    failed?: boolean;
    editPath?: string;
    filePath?: string;
    oldString?: string;
    newString?: string;
  };
}

const prompt = (seq: number, text: string): Block => ({ seq, kind: 'user', sidechain: false, text, turnId: `e2e-${seq}` });
const say = (seq: number, text: string): Block => ({ seq, kind: 'assistant', sidechain: false, text });
const bash = (seq: number, summary: string, failed = false): Block => ({
  seq,
  kind: 'tool',
  sidechain: false,
  tool: { name: 'Bash', category: 'shell', summary, out: failed ? 'exit code 1' : 'ok', failed },
});
const edit = (seq: number, file: string): Block => ({
  seq,
  kind: 'tool',
  sidechain: false,
  tool: { name: 'Edit', category: 'edit', summary: file, editPath: file, filePath: file, oldString: 'a', newString: 'b', out: 'ok' },
});

/** how see-through a control really is: its own opacity times every ancestor's
 *  (the stylesheet fades the bar the buttons sit in, not the buttons) */
const opacity = (el: Locator): Promise<string> =>
  el.evaluate((e) => {
    let o = 1;
    for (let n: Element | null = e; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
    return String(o);
  });
const replyRow = (w: Page, head: number): Locator => w.locator(`[data-reply-fold="${head}"]`);
const foldButton = (w: Page, head: number): Locator => replyRow(w, head).locator('button[data-feed-expander]');
const foldAllButton = (w: Page, head: number): Locator => replyRow(w, head).locator('button[data-reply-fold-all]');
const promptBlock = (w: Page, seq: number): Locator => w.locator(`[data-feed-seq="${seq}"]`);

/** #1983: a real wheel up the feed, then wait for the target to be on screen */
async function bringIntoView(w: Page, target: Locator): Promise<void> {
  const region = w.locator('[data-feed-region]');
  await region.hover({ position: { x: 12, y: 12 } });
  await w.mouse.wheel(0, -100_000);
  await expect(target).toBeInViewport({ timeout: 10_000 });
}

test.describe('a whole reply folds under its prompt (issue 1609)', () => {
  let a: LaunchedApp | undefined;

  test.afterEach(async () => {
    await a?.cleanup();
    a = undefined;
  });

  async function open(): Promise<{ w: Page; title: string; liveId: string }> {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const app = a;
    const w = app.window;
    const title = path.basename(folder);
    await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
    // the CI window's size, on the test screen (#1353)
    await app.app.evaluate(({ BrowserWindow }, box) => {
      BrowserWindow.getAllWindows()[0]?.setBounds(box);
    }, onTestDisplay(app, { x: 40, y: 40, width: 1008, height: 700 }));
    const liveId = await pollAsync(async () => {
      const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{
        title: string;
        liveId?: string;
      }>;
      return cards.find((c) => c.title === title)?.liveId ?? null;
    }, 'no live session to stream into');
    await expect(w.locator('[data-feed-region]')).toBeVisible({ timeout: 25_000 });
    // read the size the window really got: everything below asserts at it
    const size = await w.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    expect(size.width).toBeGreaterThan(600);
    expect(size.height).toBeGreaterThan(400);
    return { w, title, liveId };
  }

  test('hover shows the control; one reply folds to a row and back; "Fold all earlier replies"', async () => {
    const { w, liveId } = await open();
    const blocks: Block[] = [
      prompt(101, 'fix the build please'),
      say(102, 'Looking at it.'),
      bash(103, 'npm ci'),
      bash(104, 'npm test', true),
      edit(105, 'src/a.ts'),
      edit(106, 'src/b.ts'),
      bash(107, 'npm test'),
      say(108, 'FIRST_ANSWER: fixed.'),
      prompt(109, 'now update the docs'),
      say(110, 'SECOND_ANSWER: done.'),
      prompt(111, 'and the changelog'),
      say(112, 'LATEST_ANSWER: added.'),
    ];
    await a!.app.evaluate(
      ({ BrowserWindow }, { id, list }) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        for (const block of list) wc.send('sessions:feedBlock', { sessionId: id, block });
      },
      { id: liveId, list: blocks }
    );
    await expect(w.getByText('LATEST_ANSWER')).toBeVisible({ timeout: 15_000 });
    await expect(w.locator('[data-reply-fold]')).toHaveCount(3);

    // THE DEFAULT VIEW IS UNCHANGED: the control is there and cannot be seen,
    // and it takes no room in the conversation
    await expect(w.locator('[data-reply-fold-folded]')).toHaveCount(0);
    expect(await opacity(foldButton(w, 101))).toBe('0');
    expect(await replyRow(w, 101).evaluate((e) => e.getBoundingClientRect().height)).toBe(0);

    // hovering the prompt shows it
    await bringIntoView(w, promptBlock(w, 101));
    await promptBlock(w, 101).hover();
    await expect.poll(() => opacity(foldButton(w, 101))).toBe('1');
    await expect(foldButton(w, 101)).toHaveText('Fold reply');
    await expect(foldButton(w, 101)).toBeInViewport();

    // fold it: the prompt and one row
    await foldButton(w, 101).click();
    const row = replyRow(w, 101);
    await expect(row).toHaveAttribute('data-reply-fold-folded', '');
    await expect(w.getByText('FIRST_ANSWER')).toHaveCount(0);
    await expect(row.locator('[data-reply-fold-count]')).toHaveText('5 steps, 2 files changed');
    // ⚠️ nothing is hidden for good: the failed command is on the folded row
    await expect(row.locator('[data-reply-fold-failed]')).toHaveText('1 failed');
    await expect(row.locator('[data-reply-fold-failed]')).toBeVisible();
    expect((await row.boundingBox())!.height).toBeLessThan(60);
    await expect(w.getByText('fix the build please')).toBeVisible();

    // click again: it is all back
    await foldButton(w, 101).click();
    await expect(w.getByText('FIRST_ANSWER')).toHaveCount(1);
    await expect(replyRow(w, 101)).not.toHaveAttribute('data-reply-fold-folded', '');

    // "Fold all earlier replies", from the latest prompt: just the prompts and
    // the latest answer
    await w.locator('[data-feed-region]').hover({ position: { x: 12, y: 12 } });
    await w.mouse.wheel(0, 100_000);
    await expect(promptBlock(w, 111)).toBeInViewport({ timeout: 10_000 });
    await promptBlock(w, 111).hover();
    await expect.poll(() => opacity(foldAllButton(w, 111))).toBe('1');
    await foldAllButton(w, 111).click();
    await expect(w.locator('[data-reply-fold-folded]')).toHaveCount(2);
    await expect(w.getByText('FIRST_ANSWER')).toHaveCount(0);
    await expect(w.getByText('SECOND_ANSWER')).toHaveCount(0);
    await expect(w.getByText('LATEST_ANSWER')).toBeVisible();
    // the session can be scanned by what was asked: every prompt on one screen
    for (const seq of [101, 109, 111]) await expect(promptBlock(w, seq)).toBeInViewport();

    // "Unfold all", on a folded row's hover
    await replyRow(w, 109).hover();
    await expect.poll(() => opacity(foldAllButton(w, 109))).toBe('1');
    await expect(foldAllButton(w, 109)).toHaveText('Unfold all');
    await foldAllButton(w, 109).click();
    await expect(w.locator('[data-reply-fold-folded]')).toHaveCount(0);
    await expect(w.getByText('FIRST_ANSWER')).toHaveCount(1);
    await expect(w.getByText('SECOND_ANSWER')).toHaveCount(1);
  });

  test('the control is reachable from the keyboard: on focus it shows', async () => {
    const { w, liveId } = await open();
    await a!.app.evaluate(
      ({ BrowserWindow }, { id, list }) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        for (const block of list) wc.send('sessions:feedBlock', { sessionId: id, block });
      },
      { id: liveId, list: [prompt(201, 'first'), say(202, 'ONE'), prompt(203, 'second'), say(204, 'TWO')] }
    );
    await expect(w.getByText('TWO')).toBeVisible({ timeout: 15_000 });
    // the arrow-key walk moves focus with `.focus()`; this is what it lands on
    await w.mouse.move(0, 0);
    expect(await opacity(foldButton(w, 201))).toBe('0');
    await foldButton(w, 201).focus();
    await expect.poll(() => opacity(foldButton(w, 201))).toBe('1');
    await w.keyboard.press('Enter');
    await expect(replyRow(w, 201)).toHaveAttribute('data-reply-fold-folded', '');
    await expect(w.getByText('ONE', { exact: true })).toHaveCount(0);
    // …and the keyboard is still on it, now saying the reply is folded
    await expect(foldButton(w, 201)).toBeFocused();
    await expect(foldButton(w, 201)).toHaveAttribute('aria-expanded', 'false');
  });

  test('Ctrl+F still finds text inside a folded reply, and stepping to it opens the reply', async () => {
    const { w, title } = await open();
    const send = streamPrompter(a!);
    // a turn the fake answers with two blocks holding the needle, then a second
    // turn so the first reply has an end
    await send(title, '!bulk 2 said FOLDED_NEEDLE_');
    await expect(w.getByText('FOLDED_NEEDLE_2')).toBeVisible({ timeout: 25_000 });
    await send(title, 'a later question');
    await expect(w.getByText('FAKE-REPLY: a later question')).toBeVisible({ timeout: 25_000 });

    // fold the first reply
    const firstPrompt = w.locator('[data-feed-block="user"]').first();
    await bringIntoView(w, firstPrompt);
    await firstPrompt.hover();
    const row = w.locator('[data-reply-fold]').first();
    const fold = row.locator('button[data-feed-expander]');
    await expect.poll(() => opacity(fold)).toBe('1');
    await fold.click();
    await expect(row).toHaveAttribute('data-reply-fold-folded', '');
    const feed = w.locator('[data-feed-region]');
    await expect(feed.getByText('FOLDED_NEEDLE_1')).toHaveCount(0);

    // find: the prompt holds the needle once and the reply twice
    await w.keyboard.press(`${MOD}+f`);
    await w.locator('[data-testid="find-input"]').fill('FOLDED_NEEDLE_');
    await expect(w.locator('[data-testid="find-count"]')).toHaveText(/of 3$/, { timeout: 15_000 });
    // step until the current match is one of the reply's
    const current = w.locator('mark[data-feed-match-current]');
    await expect
      .poll(
        async () => {
          if ((await feed.getByText('FOLDED_NEEDLE_1').count()) > 0) return true;
          await w.keyboard.press('Enter');
          return false;
        },
        { timeout: 15_000 }
      )
      .toBe(true);
    // the reply is open, and the match is on screen
    await expect(w.locator('[data-reply-fold-folded]')).toHaveCount(0);
    await expect(current).toBeInViewport();
  });
});
