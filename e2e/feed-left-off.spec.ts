// Issue 1871 — "New since you last looked" and "Where I left off".
//
// What the line is and where it goes are unit tested (`lib/left-off.test.ts`,
// `FeedView.left-off.test.tsx`). What is left for the real app is the geometry
// jsdom cannot lay out: coming back to a session that wrote a screenful while
// you were away leaves the view on the newest message with the line ABOVE the
// window, the button beside "Jump to latest" puts the line on screen, and
// scrolling on past it takes it away.
//
// "AWAY" IS THE WINDOW LOSING THE FOCUS, sent as the window's own blur and
// focus events. Asking Electron to blur a window that the OS never focused
// delivers nothing (see `blurApp` in the fixture), and the feed listens to the
// events, so the events are what is sent. The blocks arrive through the same
// channel the stream feed uses, as `feed-reply-fold.spec.ts` sends them.
//
// AT THE CI WINDOW'S SIZE: about 1008 x 700, read back rather than assumed.
import { test, expect, Page } from '@playwright/test';
import path from 'path';
import { launchApp, LaunchedApp, pollAsync, tempProjectFolder, onTestDisplay } from './fixtures/app';

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };

interface Block {
  seq: number;
  kind: string;
  sidechain: boolean;
  text?: string;
  turnId?: string;
}

const prompt = (seq: number, text: string): Block => ({ seq, kind: 'user', sidechain: false, text, turnId: `e2e-${seq}` });
const say = (seq: number, text: string): Block => ({ seq, kind: 'assistant', sidechain: false, text });

const line = (w: Page) => w.locator('[data-feed-left-off]');
const leftOffButton = (w: Page) => w.locator('[data-feed-left-off-jump]');
const jumpLatest = (w: Page) => w.locator('[data-feed-jump-latest]');

test.describe('"New since you last looked" (issue 1871)', () => {
  let a: LaunchedApp | undefined;

  test.afterEach(async () => {
    await a?.cleanup();
    a = undefined;
  });

  test('away, a screenful arrives, back: the line, the button, and scrolling past it', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const app = a;
    const w = app.window;
    const title = path.basename(folder);
    await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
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
    const size = await w.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    expect(size.width).toBeGreaterThan(600);
    expect(size.height).toBeGreaterThan(400);

    const send = async (list: Block[]): Promise<void> => {
      await app.app.evaluate(
        ({ BrowserWindow }, { id, list }) => {
          const wc = BrowserWindow.getAllWindows()[0].webContents;
          for (const block of list) wc.send('sessions:feedBlock', { sessionId: id, block });
        },
        { id: liveId, list }
      );
    };
    const away = (): Promise<void> => w.evaluate(() => void window.dispatchEvent(new Event('blur')));
    const back = (): Promise<void> => w.evaluate(() => void window.dispatchEvent(new Event('focus')));

    // what you read before you left
    const before: Block[] = [prompt(101, 'run the whole test suite')];
    for (let i = 1; i <= 30; i++) before.push(say(101 + i, `READ_BEFORE_${i}`));
    await send(before);
    await expect(w.getByText('READ_BEFORE_30')).toBeVisible({ timeout: 15_000 });

    // AWAY AND BACK WITH NOTHING NEW: nothing is drawn
    await away();
    await back();
    await expect(line(w)).toHaveCount(0);
    await expect(leftOffButton(w)).toHaveCount(0);

    // AWAY, and a screenful arrives
    await away();
    const news: Block[] = [];
    for (let i = 1; i <= 30; i++) news.push(say(200 + i, `NEW_WHILE_AWAY_${i}`));
    await send(news);
    await expect(w.getByText('NEW_WHILE_AWAY_30')).toBeAttached({ timeout: 15_000 });
    // not while still away
    await expect(line(w)).toHaveCount(0);

    // BACK: the view is on the newest message, the line is above it, off screen
    await back();
    await expect(line(w)).toHaveCount(1);
    await expect(line(w)).toHaveText('New since you last looked');
    await expect(w.getByText('NEW_WHILE_AWAY_30')).toBeInViewport();
    await expect(line(w)).not.toBeInViewport();
    // it sits between the last block you saw and the first new one
    const order = await w.evaluate(() => {
      const l = document.querySelector('[data-feed-left-off]')!;
      const last = document.querySelector('[data-feed-seq="131"]')!;
      const first = document.querySelector('[data-feed-seq="201"]')!;
      const after = (x: Element, y: Element): boolean => (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      return after(last, l) && after(l, first);
    });
    expect(order).toBe(true);

    // THE BUTTON, beside where "Jump to latest" goes
    await expect(leftOffButton(w)).toBeVisible();
    await expect(leftOffButton(w)).toHaveText('↑ Where I left off');
    await leftOffButton(w).click();
    await expect(line(w)).toBeInViewport();
    await expect(w.getByText('NEW_WHILE_AWAY_1', { exact: true })).toBeInViewport();
    // the button is done; the way back down is "Jump to latest"
    await expect(leftOffButton(w)).toHaveCount(0);
    await expect(jumpLatest(w)).toBeVisible();

    // SCROLLED PAST: read on to the bottom and the line is gone
    await w.locator('[data-feed-region]').hover({ position: { x: 12, y: 12 } });
    await w.mouse.wheel(0, 100_000);
    await expect(w.getByText('NEW_WHILE_AWAY_30')).toBeInViewport({ timeout: 10_000 });
    await expect(line(w)).toHaveCount(0);
  });
});
