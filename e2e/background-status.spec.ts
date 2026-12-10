// "background": the turn is over, and something it started is still running
// (#1752).
//
// A session that kicks off a long job in the background (a pipeline it polls,
// a build) and ends its turn used to say "waiting", the same word as a session
// waiting on YOU. Now its tab, its row in the left list, its card header and
// its strip pill say "background" in the calm blue, the word says on hover what
// it is waiting on, and a blue note says what is running and for how long.
// When the job ends, the session picks up by itself, finishes, and is "waiting
// for you".
//
// Driven by the fake stream CLI's `!bg <seconds> <what>`, which plays the
// shape #1752's probe measured on the real CLI for a `Bash` run in the
// background (`spike/probes/1752/captures/bash.json`): the task is listed in
// `background_tasks_changed`, the turn ends, then the list empties and the CLI
// starts a turn of its own. The derived-state rules are rail-view.test's and
// session-store.test's; this is what a glance reads, on every surface.
import { test, expect, Page } from '@playwright/test';
import path from 'path';
import { launchApp, LaunchedApp, streamPrompter, tempProjectFolder } from './fixtures/app';

const rail = (w: Page) => w.locator('nav');
const row = (w: Page, title: string) => rail(w).locator('.rail-row').filter({ hasText: title });
const tab = (w: Page, title: string) =>
  w.locator('.dv-tabs-container .dv-tab').filter({ hasText: title }).locator('.identity-tab');
const header = (w: Page, title: string) => w.getByTestId('card-header').filter({ hasText: title });
const strip = (w: Page) => w.getByTestId('sessions-strip');
const pill = (w: Page, title: string) =>
  strip(w)
    .locator('[data-strip-pill]')
    .filter({ has: w.locator('[data-strip-pill-title]', { hasText: title }) });

const JOB = 'Poll pipeline 1234 until it finishes';
// The job's clock starts when the fake lists it, so every "background"
// assertion below has to land inside this window. Generous, for a loaded CI
// runner: the reads take a second or two on this desktop.
const JOB_SECONDS = 45;

test.describe('background work (#1752)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  test('a finished turn with a job still running says "background" everywhere, then "waiting for you" when it is done', async () => {
    test.setTimeout(180_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const title = path.basename(folder);
    await expect(row(w, title)).toBeVisible({ timeout: 25_000 });

    const prompt = streamPrompter(a);
    await prompt(title, `!bg ${JOB_SECONDS} ${JOB}`);
    await expect(w.getByText(`BACKGROUND-STARTED: ${JOB}`)).toBeVisible({ timeout: 30_000 });

    // ── the left list: "background", not a waiting state, its own handle ──
    await expect(row(w, title).locator('[data-rail-state]')).toHaveText('background', { timeout: 15_000 });
    await expect(row(w, title)).toHaveAttribute('data-session-status', 'background');
    await expect(row(w, title)).not.toHaveAttribute('data-wait-state', /./);
    // not a demand, and not lit as finished-and-waiting either
    await expect(row(w, title)).toHaveAttribute('data-needs-you', 'false');
    await expect(row(w, title)).not.toHaveAttribute('data-finished', 'true');
    // the word says on hover what it is waiting on
    await expect(row(w, title).locator('[data-rail-state]')).toHaveAttribute('title', `Waiting on: ${JOB}`);

    // ── the tab ──
    const word = tab(w, title).locator('[data-tab-state]');
    await expect(word).toHaveText('background');
    await expect(word).toHaveAttribute('data-tab-state', 'background');
    await expect(tab(w, title)).not.toHaveAttribute('data-wait-state', /./);

    // ── the card header's pill ──
    const headerPill = header(w, title).locator('.status-pill');
    await expect(headerPill).toHaveText('background');
    await expect(headerPill).toHaveAttribute('title', `Waiting on: ${JOB}`);

    // ── the strip pill: the sessions across the top instead of down the left ──
    await w.locator('[data-placement="top"]').click();
    await expect(strip(w)).toBeVisible();
    await expect(pill(w, title).locator('[data-strip-pill-state]')).toHaveText('background');
    await expect(pill(w, title)).toHaveAttribute('data-session-status', 'background');
    await expect(pill(w, title)).not.toHaveAttribute('data-wait-state', /./);

    // ── the background note: what, and for how long ──
    const note = w.locator('[data-background-note]');
    await expect(note).toBeVisible();
    await expect(note).toContainText(`${JOB} (under a minute)`);

    // ── the job ends: the session picks up by itself and finishes its turn ──
    await expect(w.getByText(`BACKGROUND-DONE: ${JOB}`)).toBeVisible({ timeout: (JOB_SECONDS + 30) * 1000 });
    await expect(word).toHaveText('waiting for you', { timeout: 15_000 });
    await expect(tab(w, title)).toHaveAttribute('data-wait-state', 'waiting');
    await expect(headerPill).toHaveText('waiting for you');
    await expect(pill(w, title).locator('[data-strip-pill-state]')).toHaveText('waiting for you');
    await expect(note).toHaveCount(0);

    // "waiting for you" is longer than the "waiting" the tab and the strip
    // pill used to say. It stays on one line and INSIDE its tab and its pill
    // (the pill has a maximum width; its title gives way first). Measured, not
    // assumed: Linux CI's fonts are wider than this desktop's.
    const inside = async (outer: ReturnType<typeof tab>, inner: ReturnType<typeof tab>): Promise<void> => {
      const o = (await outer.boundingBox())!;
      const i = (await inner.boundingBox())!;
      expect(i.x, 'starts inside').toBeGreaterThanOrEqual(o.x - 0.5);
      expect(i.x + i.width, 'ends inside').toBeLessThanOrEqual(o.x + o.width + 0.5);
      // one line: no taller than the font's own line box, give or take padding
      const lineBox = await inner.evaluate((el) => parseFloat(getComputedStyle(el).fontSize) * 1.6 + 4);
      expect(i.height, 'one line').toBeLessThanOrEqual(lineBox);
    };
    await inside(tab(w, title), word);
    await inside(pill(w, title), pill(w, title).locator('[data-strip-pill-state]'));

    // ...and the left list, back down the side
    await w.locator('[data-placement="left"]').click();
    await expect(row(w, title)).toHaveAttribute('data-wait-state', 'waiting', { timeout: 10_000 });
    await expect(row(w, title).locator('[data-rail-state]')).toHaveText('waiting for you');
  });
});
