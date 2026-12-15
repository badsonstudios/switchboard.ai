// Issue 1613 — the session card's prompt-cache countdown.
//
// Off by default; Settings ▸ Sessions turns it on. The fact is read from the
// transcript's own usage records, so the spec appends assistant lines in the
// shape the real CLI writes (the fake writes no usage of its own), to the
// transcript the app follows. No fixture changes.
//
// NO WALL-CLOCK ASSERTION. The lines are stamped relative to now with margins
// of an hour: a 1-hour cache touched a minute ago is warm for the next 58
// minutes whatever the machine does, and a 5-minute one touched two hours ago
// is cold. The minute count itself is asserted by the unit tests, against an
// injected clock.
//
// SIZE. Windows CI opens the window about 1008 wide, and Linux CI's fonts are
// about 5% wider; the card there is narrow. The spec sizes the window to that,
// reads what it actually got, and asserts the chip sits inside the card's
// readouts without pushing anything off the strip. Then it narrows the window
// further and checks the chip gives way rather than the tabs.
import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import {
  closeSettings,
  findFile,
  launchApp,
  LaunchedApp,
  openSettingsTab,
  pollAsync,
  streamPrompter,
  tempProjectFolder,
} from './fixtures/app';
import { FAKE_SESSION_ID } from '../src/main/providers/fake-stream-ids';

let a: LaunchedApp | undefined;
test.afterEach(async () => {
  const app = a;
  a = undefined;
  await app?.cleanup();
});

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** One assistant line with cache usage, in the shape the real CLI writes. */
function cacheLine(folder: string, id: string, minutesAgo: number, ttl: '5m' | '1h', output = 20): string {
  return (
    JSON.stringify({
      type: 'assistant',
      sessionId: FAKE_SESSION_ID,
      cwd: folder,
      timestamp: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
      message: {
        id,
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        content: [{ type: 'text', text: 'CACHE LINE' }],
        usage: {
          input_tokens: 3,
          output_tokens: output,
          cache_read_input_tokens: 1200,
          cache_creation_input_tokens: 400,
          cache_creation: {
            ephemeral_5m_input_tokens: ttl === '5m' ? 400 : 0,
            ephemeral_1h_input_tokens: ttl === '1h' ? 400 : 0,
          },
        },
      },
    }) + '\n'
  );
}

test('the cache countdown: off by default, warm and cold from the transcript, fits a narrow card (#1613)', async () => {
  test.setTimeout(150_000);
  const folder = tempProjectFolder();
  const title = path.basename(folder);
  a = await launchApp({ seedFolder: folder });
  const w = a.window;
  await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
  await a.app.evaluate(
    ({ BrowserWindow }, box) => BrowserWindow.getAllWindows()[0]?.setBounds(box),
    { x: 0, y: 0, width: 1008, height: 700 }
  );

  // one real turn, so the fake writes the transcript the watcher binds to
  await streamPrompter(a)(title, 'hello');
  await expect(w.getByText(/FAKE-REPLY/).first()).toBeVisible({ timeout: 30_000 });
  const file = await pollAsync(
    () => Promise.resolve(findFile(a!.home, `${FAKE_SESSION_ID}.jsonl`)),
    'the fake never wrote its transcript',
    30_000
  );

  // a reply that touched a 5-minute cache two hours ago. Its output count shows
  // in the status bar's usage total, which says the app has read the line.
  fs.appendFileSync(file, cacheLine(folder, 'msg_cache_1613_a', 120, '5m', 4321));
  await expect(w.getByText(/^↓4\.3k · /)).toBeVisible({ timeout: 25_000 });

  const chip = w.locator('[data-testid="card-cache-countdown"]');
  // Off by default: the fact is there, and nothing shows it
  await expect(chip).toHaveCount(0);

  let d = await openSettingsTab(w, 'sessions');
  const choice = d.locator('[data-settings-field="cacheCountdown"]');
  await expect(choice).toHaveValue('off');
  await choice.selectOption('always');
  await closeSettings(w);

  await expect(chip).toHaveText('cache cold', { timeout: 15_000 });
  await expect(chip).toHaveAttribute('title', /Prompt cache cold/);

  // a newer reply, a minute ago, on a 1-hour cache: warm again
  fs.appendFileSync(file, cacheLine(folder, 'msg_cache_1613_b', 1, '1h'));
  await expect(chip).toHaveText(/^cache warm · 5\dm$/, { timeout: 25_000 });
  await expect(chip).toHaveAttribute('title', /1-hour lifetime/);

  // at the size the window really got, the chip is inside the strip and the
  // tabs keep clear of it
  const measure = (): Promise<{ width: number; strip: Box; tabs: Box[]; readouts: Box; chip: Box | null }> =>
    w.evaluate(() => {
      const box = (el: Element): Box => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      };
      const list = document.querySelector('[data-testid="view-tabs"]');
      const side = document.querySelector('[data-testid="view-readouts"]');
      const c = document.querySelector('[data-testid="card-cache-countdown"]');
      if (!list || !side || !list.parentElement) throw new Error('no tab strip to measure');
      return {
        width: window.innerWidth,
        strip: box(list.parentElement),
        tabs: [...list.querySelectorAll('[role="tab"]')].map(box),
        readouts: box(side),
        chip: c ? box(c) : null,
      };
    });
  const fits = (m: Awaited<ReturnType<typeof measure>>, label: string): void => {
    const lastTab = Math.max(...m.tabs.map((t) => t.right));
    expect(lastTab, `${label}: a tab is drawn over the readouts`).toBeLessThanOrEqual(m.readouts.left + 0.5);
    expect(m.readouts.right, `${label}: the readouts spill past the strip`).toBeLessThanOrEqual(m.strip.right + 0.5);
    const stripHeight = m.strip.bottom - m.strip.top;
    const tabHeight = Math.max(...m.tabs.map((t) => t.bottom - t.top));
    expect(stripHeight, `${label}: the strip grew a second line`).toBeLessThan(tabHeight + 12);
  };
  const wide = await measure();
  test.info().annotations.push({ type: 'window width', description: String(wide.width) });
  expect(wide.tabs.length).toBeGreaterThan(2);
  fits(wide, `at ${wide.width}px`);
  // and the chip itself is whole, inside the readouts, on the strip's line
  expect(wide.chip).not.toBeNull();
  expect(wide.chip!.right).toBeLessThanOrEqual(wide.readouts.right + 0.5);
  expect(wide.chip!.left).toBeGreaterThanOrEqual(wide.readouts.left - 0.5);
  expect(wide.chip!.top).toBeGreaterThanOrEqual(wide.strip.top - 0.5);
  expect(wide.chip!.bottom).toBeLessThanOrEqual(wide.strip.bottom + 0.5);

  // narrower still: the chip gives way, the tabs do not move onto it
  await a.app.evaluate(
    ({ BrowserWindow }, box) => BrowserWindow.getAllWindows()[0]?.setBounds(box),
    { x: 0, y: 0, width: 560, height: 700 }
  );
  await expect.poll(async () => (await measure()).width, { timeout: 10_000 }).toBeLessThan(wide.width);
  fits(await measure(), 'narrowed');

  // tooltip mode: a small clock, the words on hover
  d = await openSettingsTab(w, 'sessions');
  await d.locator('[data-settings-field="cacheCountdown"]').selectOption('tooltip');
  await closeSettings(w);
  await expect(chip.locator('svg')).toHaveCount(1);
  await expect(chip).toHaveText('');
  await expect(chip).toHaveAttribute('title', /Prompt cache warm/);

  // and Off takes it away again
  d = await openSettingsTab(w, 'sessions');
  await d.locator('[data-settings-field="cacheCountdown"]').selectOption('off');
  await closeSettings(w);
  await expect(chip).toHaveCount(0);
});
